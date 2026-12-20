const UA = { 'User-Agent': 'Mozilla/5.0 (JARVIS)' }
const search = async (q) => (await (await fetch(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0`, { headers: UA })).json()).quotes ?? []
const meta = async (t) => { try { const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t)}?range=1d&interval=1d`, { headers: UA }); if (!r.ok) return 'HTTP ' + r.status; const m = (await r.json())?.chart?.result?.[0]?.meta; return m ? `${m.currency} | ${m.longName ?? ''} | ${m.shortName ?? ''} | ${m.instrumentType} | ${m.fullExchangeName}` : 'no meta' } catch { return 'err' } }
console.log('--- direct chart meta for candidate tickers ---')
for (const t of ['MAERSK-A.CO', 'MAERSK-B.CO', 'CARL-B.CO', 'SXR8.DE', 'VWCE.DE']) console.log(t.padEnd(12), await meta(t))
for (const q of ['MAERSK-A.CO', 'Maersk', 'Moller Maersk', 'Carlsberg', 'Vanguard FTSE All-World']) {
  const res = await search(q)
  console.log(`\n### "${q}" -> ${res.length}`)
  for (const r of res.slice(0, 6)) console.log(`  ${String(r.symbol).padEnd(13)} ${String(r.quoteType).padEnd(10)} ${String(r.exchange).padEnd(5)} "${(r.longname ?? r.shortname ?? '').slice(0, 44)}"`)
}
