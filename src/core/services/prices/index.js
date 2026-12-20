import { quoteKey } from '../../lib/valuation.js'
import { finnhub } from '../finnhub/client.js'
import { fetchYahoo } from './yahoo.js'
import { fetchCoinGecko } from './coingecko.js'
import { fetchFxRates, fallbackRates } from './fx.js'

// Price orchestrator. Only real data: if a provider fails for a symbol we reuse that symbol's
// last good quote (flagged stale) or leave it unpriced - we never invent a number.
//
// Routing for "yahoo"-source holdings: Finnhub first when a key is saved and the ticker is a US
// listing; everything Finnhub can't or won't serve (no key, non-US ticker, rate limit, error)
// falls through to Yahoo. Crypto goes to CoinGecko.

/** Unique quote requests for a flat list of holdings. Manual-priced holdings need no fetch. */
export function buildRequests(holdings) {
  const seen = new Map()
  for (const h of holdings) {
    if (h.source === 'manual') continue
    const key = quoteKey(h)
    if (!seen.has(key)) seen.set(key, { key, source: h.source, providerId: h.providerId, currency: h.currency })
  }
  return [...seen.values()]
}

/**
 * @param base the base currency everything is valued in (rates come back as 1 X = n base)
 * @returns {{ quotes, fx, status: 'idle'|'live'|'partial'|'error', errors: string[], fetchedAt: number,
 *             finnhub: { status, calls, cached, served } }}
 *   idle = nothing to fetch; live = every quote fresh; partial = some stale/missing; error = none fresh.
 * `previous` is the last result's quotes, used as the stale fallback.
 */
export async function fetchMarketData(holdings, { base, signal, previous = {}, finnhubClient = finnhub } = {}) {
  const requests = buildRequests(holdings)
  const errors = []

  const stockRequests = requests.filter((r) => r.source === 'yahoo')
  const fh = await finnhubClient.fetchQuotes(stockRequests, { signal })
  const yahooTodo = stockRequests.filter((r) => !fh.quotes[r.key])

  // Rates are only worth a request when something is not already in the base currency, or a quote might arrive in another one.
  const needsFx = requests.length > 0 || holdings.some((h) => h.currency !== base)
  const [yahoo, gecko, fx] = await Promise.all([
    fetchYahoo(yahooTodo, signal),
    fetchCoinGecko(requests.filter((r) => r.source === 'coingecko'), signal),
    needsFx
      ? fetchFxRates(base, signal, { needed: holdings.map((h) => h.currency) }).catch((e) => {
          if (e.name !== 'AbortError') errors.push(e.message)
          return fallbackRates(base)
        })
      : { base, toBase: { [base]: 1 }, source: 'live', asOf: Date.now() },
  ])
  errors.push(...fh.errors, ...yahoo.errors, ...gecko.errors)

  const quotes = { ...yahoo.quotes, ...gecko.quotes, ...fh.quotes }
  for (const r of requests) {
    if (!quotes[r.key] && previous[r.key]) quotes[r.key] = { ...previous[r.key], live: false, stale: true }
  }

  // A quote is only usable if its currency can be converted. Say so instead of leaving the position silently unpriced.
  const noRate = new Set(Object.values(quotes).map((q) => q.currency).filter((c) => c && c !== base && !fx.toBase[c]))
  for (const c of noRate) errors.push(`no FX rate for ${c} - positions quoted in it stay unpriced`)

  const fresh = requests.filter((r) => quotes[r.key]?.live).length
  const status = requests.length === 0 ? 'idle' : fresh === requests.length ? 'live' : fresh > 0 ? 'partial' : 'error'

  return {
    quotes,
    fx,
    status,
    errors,
    fetchedAt: Date.now(),
    finnhub: { status: fh.status, calls: fh.calls, cached: fh.cached, served: Object.keys(fh.quotes).length },
  }
}
