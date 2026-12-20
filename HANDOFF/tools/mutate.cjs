// Mutation check: break one safeguard at a time and confirm the regression tests notice. Always restores the original files.
const fs = require('fs')
const { execSync } = require('child_process')
const root = require('path').join(__dirname, '..', '..') + '/'
const files = { inst: 'src/core/lib/instrument.js', res: 'src/core/services/prices/resolve.js', san: 'src/core/store/sanitize.js', csv: 'src/core/lib/portfolioCsv.js', tick: 'src/core/lib/tickers.js' }
const original = Object.fromEntries(Object.entries(files).map(([k, p]) => [k, fs.readFileSync(root + p, 'utf8')]))

const mutations = [
  ['Acc / UCITS rule removed', 'inst', "if (f.marks.has('acc') && !marks.has('acc') && !marks.has('ucits')) reasons.push(", "if (false) reasons.push("],
  ['share-class conflict rule removed', 'inst', "if (f.shareClass && classes.size && !classes.has(f.shareClass)) reasons.push(", "if (false) reasons.push("],
  ['digit share class (A5) rule removed', 'inst', "if (f.shareClass && /\\d/.test(f.shareClass) && !classes.has(f.shareClass)) reasons.push(", "if (false) reasons.push("],
  ['MUTUALFUND not a security', 'res', "const SECURITY = /^(?:EQUITY|ETF|MUTUALFUND)$/i", "const SECURITY = /^(?:EQUITY|ETF)$/i"],
  ['encoding repair off (importer)', 'csv', "scrubText(fixMojibake(cell(row, 'name')))", "scrubText(cell(row, 'name'))"],
  ['encoding repair off (stored data)', 'san', "name: fixMojibake(String(raw.name ?? '').trim()),", "name: String(raw.name ?? '').trim(),"],
  ['dictionary matches by prefix again + IVV alias', 'tick', "export const lookupName = (name) => ALIASES.get(normName(name)) ?? null", "export const lookupName = (name) => { const n = normName(name); const a = [...ALIASES.keys()].concat(['ishares core s and p 500']).sort((x, y) => y.length - x.length).find((k) => n === k || n.startsWith(k + ' ')); return a === 'ishares core s and p 500' ? 'IVV' : ALIASES.get(a) ?? null }"],
  ['home-listing preference removed', 'res', "|| primary(b) - primary(a) || a.order - b.order", "|| a.order - b.order"],
  ['GOOG/GOOGL ambiguity check removed', 'res', "if (rivals.length > 1) result", "if (false) result"],
  ['crypto account default beats an ETF name', 'csv', "if (defaultClass && !(defaultClass === 'crypto' && ETF_NAME.test(name))) return", "if (defaultClass) return"],
]

let bad = 0
try {
  for (const [label, key, from, to] of mutations) {
    const p = root + files[key]
    if (!original[key].includes(from)) { console.log('SKIP (pattern missing): ' + label); bad++; continue }
    fs.writeFileSync(p, original[key].replace(from, to))
    let out = ''
    try { out = execSync('npx vitest run src/core/import src/core/services/prices src/core/lib/instrument.test.js src/core/lib/repair.test.js src/core/lib/tickers.test.js', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { out = (e.stdout || '') + (e.stderr || '') }
    fs.writeFileSync(p, original[key])
    const failed = (out.match(/Tests\s+(\d+) failed/) || [])[1]
    console.log((failed ? 'CAUGHT ' : 'MISSED ') + label + (failed ? `  (${failed} test${failed === '1' ? '' : 's'} fail)` : ''))
    if (!failed) bad++
  }
} finally {
  for (const [k, p] of Object.entries(files)) fs.writeFileSync(root + p, original[k])
}
console.log(bad ? `${bad} mutation(s) NOT caught` : 'all mutations caught; files restored')
