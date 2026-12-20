// Dry run, read-only: which of your own Yahoo-priced holdings would the new contradiction() check flag? Prints names and tickers only.
import fs from 'node:fs'
import path from 'node:path'
import { contradiction } from '../../src/core/lib/repair.js'
import { fetchMeta } from '../../src/core/services/prices/yahoo.js'

const store = JSON.parse(fs.readFileSync(path.join(process.env.APPDATA, 'jarvis', 'jarvis-store.json'), 'utf8'))
const state = JSON.parse(store.data['jarvis.portfolios.v2'])
const rows = []
for (const p of state.portfolios) for (const h of p.holdings) if (h.source === 'yahoo') rows.push({ acct: p.name, ...h })

let i = 0
const flagged = []
let checked = 0
await Promise.all(Array.from({ length: 5 }, async () => {
  while (i < rows.length) {
    const h = rows[i++]
    const m = await fetchMeta(h.providerId).catch(() => null)
    if (!m) continue
    checked++
    const why = contradiction(h, { provider: 'yahoo', longName: m.longName, name: m.shortName })
    if (why) flagged.push({ acct: h.acct, ticker: h.providerId, file: h.name, yahoo: m.longName ?? m.shortName, why })
  }
}))
console.log(`checked ${checked} of ${rows.length} Yahoo holdings; flagged ${flagged.length}`)
for (const f of flagged) console.log(`  FLAGGED ${f.acct} | ${f.ticker} | file="${f.file}" | yahoo="${f.yahoo}"\n          why: ${f.why}`)
