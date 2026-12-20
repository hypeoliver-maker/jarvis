// Compares INSTRUMENT fields (no amounts) of the backup and the live store.
import fs from 'node:fs'
import path from 'node:path'
const dir = path.join(process.env.APPDATA, 'jarvis')
const load = (f) => { const s = JSON.parse(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).data['jarvis.portfolios.v2']); const o = {}; for (const p of s.portfolios) for (const h of p.holdings) o[h.id] = { account: p.name, name: h.name, providerId: h.providerId, source: h.source, assetClass: h.assetClass, unresolved: h.unresolved ?? null }; return o }
const before = load('jarvis-store.backup-before-instrument-fix.json')
const after = load('jarvis-store.json')
const line = (x) => `${x.source}:${x.providerId}${x.unresolved ? '  [UNRESOLVED: ' + x.unresolved.slice(0, 90) + ']' : ''}`
let same = 0
for (const id of Object.keys(before)) {
  const b = before[id]; const a = after[id]
  if (!a) { console.log('REMOVED', b.name); continue }
  if (['name', 'providerId', 'source', 'assetClass', 'unresolved'].every((k) => a[k] === b[k])) { same++; continue }
  console.log(`${b.account.padEnd(16)} "${b.name}"\n    ${line(b)}\n -> ${line(a)}${a.assetClass !== b.assetClass ? `   (class ${b.assetClass} -> ${a.assetClass})` : ''}`)
}
console.log(`\nholdings: before ${Object.keys(before).length}, after ${Object.keys(after).length}, unchanged ${same}`)
