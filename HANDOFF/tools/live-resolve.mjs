import { resolveInstrument } from '../../src/core/services/prices/resolve.js'

// Example cases, one per identification rule. Replace them with the names from your own export.
const cases = [
  ['UCITS fund', 'iShares Core S&P 500 UCITS ETF USD (Acc)', 'EUR'],
  ['UCITS fund', 'Vanguard FTSE All-World UCITS ETF', 'EUR'],
  ['share class', 'A.P. Møller - Mærsk B', 'DKK'],
  ['share class', 'Carlsberg B', 'DKK'],
  ['share class', 'Alphabet C', 'USD'],
  ['listing', 'Nokia', 'EUR'],
  ['listing', 'Nokia', 'USD'],
  ['renamed', 'Novonesis B', 'DKK'],
  ['ampersand', 'Johnson & Johnson', 'USD'],
  ['control', 'Some Made Up Fund Name 123', 'DKK'],
]
for (const [tag, name, currency] of cases) {
  const r = await resolveInstrument({ name, currency })
  console.log(`${tag.padEnd(9)} ${name.slice(0, 44).padEnd(44)} ${currency}  ->`, r.status === 'resolved' ? `${r.ticker} [${r.via}] ${r.currency} ${r.type}${r.note ? '  NOTE: ' + r.note : ''}` : `${r.status.toUpperCase()}: ${r.reason}`)
}
