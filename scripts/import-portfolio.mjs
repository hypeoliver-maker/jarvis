// Checks / previews a portfolio CSV WITHOUT touching the app. Shows exactly what is kept and what is thrown
// away - run it before importing into the dashboard.
//
//   node scripts/import-portfolio.mjs                          check every importable file in data/
//   node scripts/import-portfolio.mjs saxo.csv                 check data/saxo.csv
//   node scripts/import-portfolio.mjs --file C:\path\to.csv    any local file
//
// Options:  --currency EUR   your base currency (default USD): assumed for value columns that name no currency
//           --kind crypto    treat the file as a crypto account (assets default to crypto)
//           --snapshot       use the file's values instead of live prices
//
// Output contains only sanitized data (ticker/name, quantity, cost, value). Raw rows are never shown.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CURRENCIES } from '../src/core/config/currencies.js'
import { scrubText } from '../src/core/lib/portfolioCsv.js'
import { listImportFiles, loadSanitized, sanitizeFile } from '../server/localImport.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.join(root, 'data')

const args = process.argv.slice(2)
const flag = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args.splice(i, 1) && true : false
}
const option = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args.splice(i, 2)[1] : null
}
const mode = flag('--snapshot') ? 'snapshot' : 'auto'
const filePath = option('--file')
const currency = (option('--currency') ?? 'USD').toUpperCase()
const kind = option('--kind') ?? 'other'
const positional = args.filter((a) => !a.startsWith('--'))

if (!CURRENCIES.includes(currency)) {
  console.log(`Unsupported --currency "${currency}". Use one of: ${CURRENCIES.join(', ')}`)
  process.exit(1)
}
const opts = { mode, baseCurrency: currency }
const portfolioFor = (filename) => {
  const stem = path.basename(filename, path.extname(filename))
  return { id: stem, name: stem, kind }
}

const num = (n, d = 2) => (n == null ? '-' : n.toLocaleString('en-US', { maximumFractionDigits: d }))
const pad = (s, n) => String(s ?? '').slice(0, n).padEnd(n)
const padL = (s, n) => String(s ?? '').slice(0, n).padStart(n)

function show(r) {
  // Filenames can carry account numbers - scrub before printing.
  console.log(`\n=== ${scrubText(r.filename).text} ===`)
  if (!r.ok) {
    console.log(`  ERROR: ${r.error}`)
    if (r.headersSeen?.length) console.log(`  Columns found: ${r.headersSeen.join(' | ')}`)
    if (r.report) printReport(r.report)
    return false
  }
  printReport(r.report)
  if (r.balancesBase) console.log(`\n  Balances from a text note (not positions): ${Object.entries(r.balancesBase).map(([c, v]) => `${c} ${num(v, 2)} ${currency}`).join(', ')}`)
  if (r.rows.length) console.log(`\n  ${pad('Name', 26)} ${pad('Ticker', 11)} ${pad('Class', 7)} ${padL('Qty', 8)} ${padL('Cost/unit', 15)} ${padL('Value (file)', 14)}  Treatment`)
  for (const p of r.rows) {
    console.log(`  ${pad(p.name, 26)} ${pad(p.ticker ?? '-', 11)} ${pad(p.assetClass, 7)} ${padL(num(p.quantity, 6), 8)} ${padL(p.avgCost != null ? `${num(p.avgCost)} ${p.currency}` : '-', 15)} ${padL(p.value != null ? `${num(p.value, 0)} ${p.valueCurrency}` : '-', 14)}  ${p.treatment === 'live' ? 'LIVE price' : 'SNAPSHOT'}${p.notes.length ? `  (${p.notes.join('; ')})` : ''}`)
  }
  const cash = Object.entries(r.cashByCurrency)
  if (cash.length) console.log(`  Cash: ${cash.map(([c, v]) => `${num(v, 0)} ${c}`).join(', ')}`)
  return true
}

function printReport(rep) {
  console.log(`  Delimiter: "${rep.delimiter}" · header line ${rep.headerLine} · ${rep.rowsRead} rows read, ${rep.rowsKept} kept`)
  console.log(`  KEPT (columns):        ${rep.keptColumns.map((c) => `${c.header} -> ${c.field}`).join(', ')}`)
  console.log(`  BLOCKED (personal-looking): ${rep.blockedColumns.length ? rep.blockedColumns.join(', ') : '(none)'}`)
  console.log(`  IGNORED (not needed):  ${rep.ignoredColumns.length ? rep.ignoredColumns.join(', ') : '(none)'}`)
  if (rep.redactedCells) console.log(`  Removed ${rep.redactedCells} cell(s) that looked like national IDs / IBANs / e-mails / account numbers`)
  for (const s of rep.skipped) console.log(`  Skipped: line ${s.line} - ${s.reason}`)
  for (const w of rep.warnings) console.log(`  Warning: ${w}`)
}

async function main() {
  if (filePath) return show(await sanitizeFile(path.resolve(filePath), portfolioFor(filePath), opts)) ? 0 : 1

  const names = positional.length ? positional : (await listImportFiles(dir)).map((f) => f.filename)
  if (!names.length) {
    console.log(`\nNo importable files (.csv / .tsv / .txt) found in ${dir}\nPut your broker exports there, or use --file <path>.`)
    return 1
  }
  let ok = true
  for (const name of names) ok = show(await loadSanitized(dir, name, portfolioFor(name), opts)) && ok
  console.log()
  return ok ? 0 : 1
}

process.exitCode = await main()
