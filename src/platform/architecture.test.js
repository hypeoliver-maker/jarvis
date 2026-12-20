import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// Guards the layering that keeps JARVIS portable to a desktop shell (Tauri / Electron):
//
//   platform/  the only place that may touch localStorage, download/file APIs or build service URLs
//   core/      UI-free logic: no React, no DOM, no storage, no hard-coded /api paths, never imports app/
//   app/       React UI: DOM is fine for rendering, but storage and service URLs go through platform/
//
// See src/platform/README.md.

const SRC = path.resolve(__dirname, '..')

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return files(p)
    return /\.(js|jsx)$/.test(e.name) && !/\.test\.js$/.test(e.name) ? [p] : []
  })
}

// Comments may legitimately mention forbidden things; scan code only.
const code = (file) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const scan = (layer, patterns) => {
  const hits = []
  for (const file of files(path.join(SRC, layer))) {
    const text = code(file)
    for (const [name, re] of patterns) if (re.test(text)) hits.push(`${path.relative(SRC, file)}: ${name}`)
  }
  return hits
}

const STORAGE = ['direct localStorage/sessionStorage', /\b(localStorage|sessionStorage)\s*(\.|\[)/]
// Our own proxy prefixes. (An upstream's own path such as '/api/calendar/earnings' is fine: it is handed to platform.http.url.)
const API_PATH = ['hard-coded proxy URL (/api/yahoo, /api/nasdaq, /api/finnhub, /api/news, /api/local-import)', /['"`]\/api\/(yahoo|nasdaq|finnhub|news|local-import)\b/]

describe('architecture', () => {
  it('core/ is UI-free and runtime-neutral', () => {
    const hits = scan('core', [
      STORAGE,
      API_PATH,
      ['React import', /from\s+['"]react(-dom)?(\/[^'"]*)?['"]/],
      ['window/document/navigator', /\b(window|document|navigator)\s*\./],
      ['new DOMParser (inject it instead)', /new\s+DOMParser/],
      ['import from app/', /from\s+['"][./]*\/app\//],
    ])
    expect(hits).toEqual([])
  })

  it('app/ keeps storage and service URLs behind platform/', () => {
    expect(scan('app', [STORAGE, API_PATH, ['direct fetch of an upstream service', /\bfetch\(\s*['"`]https?:/]])).toEqual([])
  })

  // A native confirm() / alert() / prompt() takes OS focus, and in Electron on Windows the page then cannot receive typing until the
  // window is blurred and refocused ("the settings froze"). Use useConfirm() (app/context/ConfirmContext.jsx) instead.
  it('app/ and core/ never open a native browser dialog', () => {
    const native = ['native confirm/alert/prompt', /(?<![.\w])(?:window\.)?(?:confirm|alert|prompt)\s*\(/]
    expect(scan('app', [native])).toEqual([])
    expect(scan('core', [native])).toEqual([])
  })

  it('platform/ does not depend on app/', () => {
    expect(scan('platform', [['import from app/', /from\s+['"][./]*\/app\//]])).toEqual([])
  })

  it('the Vite dev proxy comes from the same route table the services use', () => {
    const vite = readFileSync(path.resolve(SRC, '..', 'vite.config.js'), 'utf8')
    expect(vite).toMatch(/buildDevProxy/)
    expect(vite).not.toMatch(/target:\s*['"]https?:/) // no hand-written proxy targets left
  })

  // Template mode: nothing about one particular user may be baked into the code. Accounts, the base currency and the
  // locale are user data (profile); the few files that legitimately name a currency/locale/bank are listed here.
  it('is a template: no built-in accounts, base currency or locale outside the files that own that knowledge', () => {
    const allow = (names) => (file) => names.some((n) => file.split(path.sep).join('/').endsWith(n))
    const personal = [
      ['a specific bank/broker account name', /Danske (Bank|Everyday)|Nordnet (Savings|Pension)|Saxo (Bank|Trading)|Horizon Portfolio|Crypto Exchange/], // bank names + the test fixtures' account names
      ['a hard-coded DKK', /['"]DKK['"]/],
      ['a hard-coded da-DK locale', /['"]da-DK['"]/],
    ]
    const owners = {
      // Danske Bank is a stock in the finance basket; import/detect.js names the broker export formats it recognises.
      'a specific bank/broker account name': allow(['config/sectors.js', 'import/detect.js']),
      'a hard-coded DKK': allow(['config/currencies.js', 'lib/portfolioCsv.js', 'store/portfolioReducer.js']), // currency data, Nordic "kr", legacy migration
      'a hard-coded da-DK locale': allow(['config/currencies.js', 'store/portfolioReducer.js']),
    }
    const hits = []
    for (const layer of ['app', 'core']) {
      for (const file of files(path.join(SRC, layer))) {
        const text = code(file)
        for (const [name, re] of personal) if (re.test(text) && !owners[name](file)) hits.push(`${path.relative(SRC, file)}: ${name}`)
      }
    }
    expect(hits).toEqual([])
  })
})
