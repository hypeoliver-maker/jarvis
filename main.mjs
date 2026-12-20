import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, safeStorage, screen, session, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { handleLocalImport } from '../server/localImportRoute.js'
import { checkRequest, MAX_RESPONSE_BYTES, REQUEST_TIMEOUT_MS } from './httpPolicy.mjs'
import { createStore } from './store.mjs'

// J.A.R.V.I.S. desktop shell (Electron main process). Responsibilities:
//   - a frameless window with a dark title bar that matches the HUD
//   - serving the built app from its own protocol (jarvis://app) so it has a stable origin and a strict Content-Security-Policy
//   - the bridge the renderer uses (see preload.cjs): persistent store, market-data HTTP (no CORS), file dialogs, data folder import
// The React app is unchanged: it talks to src/platform/electron.js, which talks to this.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const DEV_URL = process.env.JARVIS_DEV_URL // set by `npm run desktop:dev`: load the Vite dev server instead of dist/
const SELFTEST = process.env.JARVIS_SELFTEST === '1'
const TITLEBAR_H = 36
const SCHEME = 'jarvis'
const BG = '#02050a'
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

if (SELFTEST) app.setPath('userData', path.join(app.getPath('temp'), `jarvis-selftest-${process.pid}`)) // never touch real data
if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit()

let win = null
let store = null
let dataDir = null

// ---------------------------------------------------------------------------------------------------------------- data folder
function ensureDataDir() {
  dataDir = DEV_URL ? path.join(ROOT, 'data') : path.join(app.getPath('documents'), 'JARVIS', 'data')
  fs.mkdirSync(dataDir, { recursive: true })
  const readme = path.join(dataDir, 'README.txt')
  if (!DEV_URL && !fs.existsSync(readme)) {
    fs.writeFileSync(readme, 'Drop broker exports (.csv, .tsv, .txt) in this folder, then open J.A.R.V.I.S. -> Settings -> Data -> "Import from data folder".\nFiles are read and cleaned on this computer; account numbers, names and IDs are discarded before anything reaches the dashboard.\n')
  }
}

// ---------------------------------------------------------------------------------------------------------------- window
const readWindowState = () => {
  try {
    return JSON.parse(store.get('__window') ?? '{}')
  } catch {
    return {}
  }
}
const visibleOnAScreen = (b) => screen.getAllDisplays().some((d) => b.x < d.bounds.x + d.bounds.width - 80 && b.x + b.width > d.bounds.x + 80 && b.y >= d.bounds.y - 10 && b.y < d.bounds.y + d.bounds.height - 60)

function createWindow() {
  const state = readWindowState()
  const bounds = { width: 1480, height: 1010, ...(state.bounds && visibleOnAScreen(state.bounds) ? state.bounds : {}) }
  const mac = process.platform === 'darwin'

  win = new BrowserWindow({
    ...bounds,
    minWidth: 1000,
    minHeight: 680,
    backgroundColor: BG, // no white flash while the page loads
    show: false,
    title: 'J.A.R.V.I.S.',
    icon: path.join(ROOT, 'build', 'icon.png'),
    autoHideMenuBar: true,
    // Frameless with a dark title bar: our own drag region (TitleBar.jsx) and the OS window buttons drawn over it in HUD colours.
    titleBarStyle: mac ? 'hiddenInset' : 'hidden',
    ...(mac ? { trafficLightPosition: { x: 14, y: 10 } } : { titleBarOverlay: { color: '#050b13', symbolColor: '#38e1ff', height: TITLEBAR_H } }),
    webPreferences: {
      preload: path.join(ROOT, 'electron', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: !!DEV_URL || process.env.JARVIS_DEVTOOLS === '1',
    },
  })
  if (state.maximized) win.maximize()
  win.once('ready-to-show', () => !SELFTEST && win.show())

  let normalBounds = state.bounds // the size to come back to: never the maximised / full-screen one
  const saveState = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return
    if (!win.isMaximized() && !win.isFullScreen()) normalBounds = win.getBounds()
    store.set('__window', JSON.stringify({ bounds: normalBounds, maximized: win.isMaximized() }))
  }
  win.on('resize', saveState)
  win.on('move', saveState)
  win.on('close', saveState)

  // Links open in the user's browser, never in the app; the window never navigates away from the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    const ok = DEV_URL ? url.startsWith(DEV_URL) : url.startsWith(`${SCHEME}://app`)
    if (!ok) e.preventDefault()
  })

  // Keyboard: F11 full screen, Ctrl +/-/0 zoom (handy on a HUD), F12 / Ctrl+Shift+I dev tools (only when enabled).
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return
    const wc = win.webContents
    const ctrl = input.control || input.meta
    if (input.key === 'F11') return void (e.preventDefault(), win.setFullScreen(!win.isFullScreen()))
    if (ctrl && (input.key === '=' || input.key === '+')) return void (e.preventDefault(), wc.setZoomLevel(Math.min(3, wc.getZoomLevel() + 0.5)))
    if (ctrl && input.key === '-') return void (e.preventDefault(), wc.setZoomLevel(Math.max(-3, wc.getZoomLevel() - 0.5)))
    if (ctrl && input.key === '0') return void (e.preventDefault(), wc.setZoomLevel(0))
    if (wc.isDevToolsOpened() || wc.getWebPreferences().devTools) {
      if (input.key === 'F12' || (ctrl && input.shift && input.key.toLowerCase() === 'i')) return void (e.preventDefault(), wc.toggleDevTools())
    }
  })

  win.loadURL(DEV_URL ?? `${SCHEME}://app/index.html`)
  return win
}

// ---------------------------------------------------------------------------------------------------------------- protocol: jarvis://app
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })

function registerProtocol() {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.hostname !== 'app') return new Response('Not found', { status: 404 })

    // The data folder import: the same endpoint the Vite dev server offers, answered here from the Documents/JARVIS/data folder.
    if (url.pathname.startsWith('/api/local-import')) {
      const { status, body } = await handleLocalImport({ method: request.method, host: 'app', url: url.pathname.slice('/api/local-import'.length) + url.search }, dataDir, { allowHost: (h) => h === 'app' })
      return json(status, body)
    }

    // The built app. Resolved inside dist/ only (no path traversal); unknown paths fall back to index.html.
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/' || rel === '') rel = '/index.html'
    let file = path.normalize(path.join(DIST, rel))
    if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html')

    const res = await net.fetch(pathToFileURL(file).href, { bypassCustomProtocolHandlers: true })
    const headers = new Headers(res.headers)
    headers.set('Content-Security-Policy', CSP)
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(res.body, { status: res.status, headers })
  })
}

// ---------------------------------------------------------------------------------------------------------------- IPC
const inflight = new Map() // request id -> AbortController

function registerIpc() {
  ipcMain.on('app:info', (e) => {
    e.returnValue = { name: app.getName(), version: app.getVersion(), os: process.platform, titleBarHeight: TITLEBAR_H, dataFolder: dataDir, packaged: app.isPackaged }
  })

  ipcMain.on('store:snapshot', (e) => {
    e.returnValue = store.snapshot()
  })
  ipcMain.on('store:set', (_e, k, v) => store.set(k, v))
  ipcMain.on('store:remove', (_e, k) => store.remove(k))

  ipcMain.handle('http:request', async (_e, req) => {
    const checked = checkRequest(req)
    if (!checked.ok) return { error: checked.error }
    const ctrl = new AbortController()
    let timedOut = false
    if (req.id) inflight.set(req.id, ctrl)
    const timer = setTimeout(() => ((timedOut = true), ctrl.abort()), REQUEST_TIMEOUT_MS)
    try {
      const res = await net.fetch(checked.url, { headers: checked.headers, signal: ctrl.signal, redirect: 'follow' })
      if (Number(res.headers.get('content-length')) > MAX_RESPONSE_BYTES) return { error: 'Response too large.' }
      const body = new Uint8Array(await res.arrayBuffer())
      if (body.byteLength > MAX_RESPONSE_BYTES) return { error: 'Response too large.' }
      return { status: res.status, statusText: res.statusText, headers: [...res.headers], body }
    } catch (e) {
      return { error: timedOut ? `timed out after ${REQUEST_TIMEOUT_MS / 1000}s` : ctrl.signal.aborted ? 'aborted' : e.message || 'network error' }
    } finally {
      clearTimeout(timer)
      if (req.id) inflight.delete(req.id)
    }
  })
  ipcMain.on('http:abort', (_e, id) => inflight.get(id)?.abort())

  ipcMain.handle('files:open', async (_e, opts = {}) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile', ...(opts.multiple === false ? [] : ['multiSelections'])], filters: [{ name: 'Portfolio exports', extensions: ['csv', 'tsv', 'txt'] }, { name: 'All files', extensions: ['*'] }] })
    if (r.canceled) return []
    const out = []
    for (const p of r.filePaths.slice(0, 12)) {
      try {
        const size = fs.statSync(p).size
        // Over 10 MB it cannot be a portfolio export: report the size and let the app show its own message without reading it.
        out.push({ name: path.basename(p), size, data: size <= 10 * 1024 * 1024 ? new Uint8Array(fs.readFileSync(p)) : new Uint8Array(0) })
      } catch {
        /* unreadable file: skipped */
      }
    }
    return out
  })

  ipcMain.handle('files:save', async (_e, { name, text }) => {
    if (typeof text !== 'string' || text.length > 50_000_000) return { saved: false }
    const safeName = path.basename(String(name || 'jarvis-backup.json')).replace(/[<>:"/\\|?*]/g, '_')
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), safeName), filters: [{ name: 'JSON', extensions: ['json'] }] })
    if (r.canceled || !r.filePath) return { saved: false }
    fs.writeFileSync(r.filePath, text, 'utf8')
    return { saved: true }
  })

  ipcMain.handle('shell:open', async (_e, url) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  })
  ipcMain.handle('shell:open-data', () => shell.openPath(dataDir))
}

// ---------------------------------------------------------------------------------------------------------------- self-test
// `npm run desktop:selftest`: opens the app hidden, exercises the bridge from inside the page and prints a JSON report.
async function runSelfTest() {
  const script = `(async () => {
    const n = window.jarvisNative, out = {}
    out.bridge = !!n && n.version === 1
    out.rendered = document.querySelector('#root')?.children.length > 0
    out.titleBar = !!document.querySelector('[data-titlebar]')
    out.font = document.fonts.check('13px "JetBrains Mono"')
    out.csp = (await fetch(location.href).then((r) => r.headers.get('content-security-policy'))) ?? null
    n.storage.set('selftest.k', 'v1')
    const id = n.http.nextId()
    const r = await n.http.request({ id, url: 'https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d&range=1d', method: 'GET', headers: { Accept: 'application/json' } })
    out.httpStatus = r.status ?? r.error
    out.httpBytes = r.body?.byteLength ?? 0
    out.httpBlocked = (await n.http.request({ id: n.http.nextId(), url: 'https://example.com/', method: 'GET' })).error ?? 'NOT BLOCKED'
    const local = await fetch('/api/local-import').then((r) => r.json())
    out.localImport = local.ok === true
    out.platform = document.documentElement.dataset.platform ?? null
    out.localStorageKeys = Object.keys(localStorage).filter((k) => k.startsWith('jarvis')).length
    return out
  })()`
  await new Promise((r) => win.webContents.once('did-finish-load', r))
  await new Promise((r) => setTimeout(r, 2500)) // let React render
  const report = await win.webContents.executeJavaScript(script)
  report.persisted = store.get('selftest.k') === 'v1'

  // Window facts from Electron itself (never a screen capture): is it shown, where, and how big.
  win.show()
  await new Promise((r) => setTimeout(r, 800))
  const b = win.getBounds()
  report.window = { visible: win.isVisible(), width: b.width, height: b.height, onADisplay: screen.getAllDisplays().some((d) => b.x < d.bounds.x + d.bounds.width && b.x + b.width > d.bounds.x && b.y < d.bounds.y + d.bounds.height && b.y + b.height > d.bounds.y) }
  // JARVIS_SELFTEST_SHOT=<file.png>: save a picture of the app's OWN window contents (only this window, not the screen).
  if (process.env.JARVIS_SELFTEST_SHOT) fs.writeFileSync(process.env.JARVIS_SELFTEST_SHOT, (await win.webContents.capturePage()).toPNG())
  console.log(`SELFTEST ${JSON.stringify(report)}`)
  const ok = report.bridge && report.rendered && report.titleBar && report.csp && report.httpStatus === 200 && report.httpBlocked !== 'NOT BLOCKED' && report.localImport && report.persisted
  app.exit(ok ? 0 : 1)
}

// ---------------------------------------------------------------------------------------------------------------- lifecycle
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(async () => {
  if (!DEV_URL && !fs.existsSync(path.join(DIST, 'index.html'))) {
    dialog.showErrorBox('J.A.R.V.I.S.', 'The app has not been built yet. Run "npm run build" first (or use "npm run desktop:dev").')
    return app.quit()
  }
  store = createStore({ file: path.join(app.getPath('userData'), 'jarvis-store.json'), canEncrypt: () => safeStorage.isEncryptionAvailable(), encrypt: (s) => safeStorage.encryptString(s), decrypt: (b) => safeStorage.decryptString(b) }).load()
  ensureDataDir()

  // The renderer needs no permissions (camera, notifications, geolocation...): deny everything.
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  if (!DEV_URL) Menu.setApplicationMenu(null)

  registerProtocol()
  registerIpc()
  createWindow()
  if (SELFTEST) runSelfTest().catch((e) => (console.log(`SELFTEST-ERROR ${e.stack ?? e}`), app.exit(1)))
})

app.on('before-quit', () => store?.flush())
app.on('window-all-closed', () => app.quit())
