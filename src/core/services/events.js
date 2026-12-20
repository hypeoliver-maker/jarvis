import { platform } from '../../platform/index.js'

// Upcoming earnings, ex-dividend and dividend-payout dates from Nasdaq's public calendar
// (proxied at /api/nasdaq). US-listed tickers only. Nasdaq is queried per calendar day, so we
// scan a window and keep only the symbols the user cares about.

const EARNINGS_AHEAD_DAYS = 14
const DIVIDEND_BACK_DAYS = 21 // ex-dates already passed whose payout is still upcoming
const DIVIDEND_AHEAD_DAYS = 14
const CONCURRENCY = 6

const isoDate = (d) => d.toISOString().slice(0, 10)
const addDays = (d, n) => new Date(d.getTime() + n * 86_400_000)

/** "9/22/2026" -> "2026-09-22" (null if unparseable) */
export function nasdaqDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? '').trim())
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null
}

const normSymbol = (s) => String(s ?? '').trim().toUpperCase().replace('/', '-')

const TIMES = { 'time-pre-market': 'before open', 'time-after-hours': 'after close' }

export function parseEarnings(json, date, wanted) {
  return (json?.data?.rows ?? [])
    .filter((r) => wanted.has(normSymbol(r.symbol)))
    .map((r) => ({
      id: `earn:${normSymbol(r.symbol)}:${date}`,
      kind: 'earnings',
      date,
      symbol: normSymbol(r.symbol),
      name: r.name,
      session: TIMES[r.time] ?? null,
      detail: [TIMES[r.time], r.epsForecast && r.epsForecast !== 'N/A' ? `EPS est. ${r.epsForecast}` : null].filter(Boolean).join(' · '),
    }))
}

export function parseDividends(json, wanted, todayIso, horizonIso) {
  const out = []
  for (const r of json?.data?.calendar?.rows ?? []) {
    const symbol = normSymbol(r.symbol)
    if (!wanted.has(symbol)) continue
    const rate = typeof r.dividend_Rate === 'number' ? `${r.dividend_Rate.toFixed(2)} USD/share` : ''
    const ex = nasdaqDate(r.dividend_Ex_Date)
    const pay = nasdaqDate(r.payment_Date)
    if (ex && ex >= todayIso && ex <= horizonIso) out.push({ id: `ex:${symbol}:${ex}`, kind: 'ex-dividend', date: ex, symbol, name: r.companyName, detail: rate })
    if (pay && pay >= todayIso && pay <= horizonIso) out.push({ id: `pay:${symbol}:${pay}`, kind: 'payout', date: pay, symbol, name: r.companyName, detail: rate })
  }
  return out
}

async function getJson(url, signal) {
  const res = await platform.http.fetch(url, { signal })
  if (!res.ok) throw new Error(`nasdaq: HTTP ${res.status}`)
  return res.json()
}

async function pool(tasks, limit) {
  const results = []
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, async () => {
      while (i < tasks.length) results[i] = await tasks[i++]().catch((e) => e)
    }),
  )
  return results
}

/** @param symbols string[] - Yahoo-style tickers; non-US ones (with a "." suffix) are ignored. */
export async function fetchEvents(symbols, signal, now = new Date()) {
  const wanted = new Set(symbols.filter((s) => !s.includes('.')).map(normSymbol))
  if (!wanted.size) return { events: [], failed: 0, scanned: 0 }

  const today = isoDate(now)
  const horizon = isoDate(addDays(now, Math.max(EARNINGS_AHEAD_DAYS, DIVIDEND_AHEAD_DAYS)))

  const tasks = []
  for (let n = 0; n <= EARNINGS_AHEAD_DAYS; n++) {
    const date = isoDate(addDays(now, n))
    tasks.push(async () => parseEarnings(await getJson(platform.http.url('nasdaq', `/api/calendar/earnings?date=${date}`), signal), date, wanted))
  }
  for (let n = -DIVIDEND_BACK_DAYS; n <= DIVIDEND_AHEAD_DAYS; n++) {
    const date = isoDate(addDays(now, n))
    tasks.push(async () => parseDividends(await getJson(platform.http.url('nasdaq', `/api/calendar/dividends?date=${date}`), signal), wanted, today, horizon))
  }

  const results = await pool(tasks, CONCURRENCY)
  const failed = results.filter((r) => r instanceof Error).length
  if (failed === results.length) throw new Error('Nasdaq calendar unreachable')

  const unique = new Map()
  for (const e of results.filter(Array.isArray).flat()) unique.set(e.id, e)
  const events = [...unique.values()].sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol))
  return { events, failed, scanned: results.length }
}
