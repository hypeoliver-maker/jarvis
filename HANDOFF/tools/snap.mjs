// Prints the INSTRUMENT fields (never quantities, costs or values) of every holding in a store file, as JSON keyed by holding id.
import fs from 'node:fs'
const [file, out] = process.argv.slice(2)
const store = JSON.parse(fs.readFileSync(file, 'utf8'))
const state = JSON.parse(store.data['jarvis.portfolios.v2'])
const snap = {}
for (const p of state.portfolios) for (const h of p.holdings) snap[h.id] = { account: p.name, name: h.name, providerId: h.providerId, source: h.source, currency: h.currency, assetClass: h.assetClass, unresolved: h.unresolved ?? null }
fs.writeFileSync(out, JSON.stringify(snap, null, 1))
console.log('holdings:', Object.keys(snap).length)
