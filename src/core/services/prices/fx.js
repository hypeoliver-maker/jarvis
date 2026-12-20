import { platform } from '../../../platform/index.js'
import { approxToBase, CURRENCIES } from '../../config/currencies.js'
import { fetchResilient } from '../../lib/http.js'

// FX via Frankfurter (ECB reference rates, CORS-enabled, no key). Rates are daily, not tick-level.
// Every result is { base, toBase: { USD: x, ... }, source, asOf } with 1 unit of X = toBase[X] units of `base`.

const TTL_MS = 30 * 60_000 // a daily rate does not need refetching with every price poll
const cache = new Map() // base -> { at, toBase, asOf }

/** Approximate offline rates (flagged source: 'fallback'): treat as placeholders and check `source` before trusting numbers built on them. */
export const fallbackRates = (base) => ({ base, toBase: approxToBase(base), source: 'fallback', asOf: null })

/** For tests. */
export const clearFxCache = () => cache.clear()

async function request(base, symbols, { signal, fetchImpl }) {
  const res = await fetchResilient(fetchImpl, platform.http.url('frankfurter', `/latest?base=${base}&symbols=${symbols.join(',')}`), { signal })
  if (!res.ok) throw Object.assign(new Error(`fx: HTTP ${res.status}`), { status: res.status })
  const data = await res.json()
  // The API returns "1 base = x USD"; we want "1 USD = y base".
  const toBase = { [base]: 1 }
  for (const [cur, perBase] of Object.entries(data?.rates ?? {})) if (perBase > 0) toBase[cur] = 1 / perBase
  if (Object.keys(toBase).length < 2) throw new Error('fx: empty response')
  return { toBase, asOf: Date.parse(data.date) || Date.now() }
}

/**
 * Rates for EVERY supported currency in one request (so a quote in a currency you don't hold - a dual listing quoted in
 * EUR - can still be converted), cached for 30 min. If the service fails, the last real rates are kept (`stale: true`)
 * rather than dropping to the approximate table; only with nothing cached does this throw.
 * @param needed  currencies that must be covered: used to retry with a narrower request if the full list is rejected
 */
export async function fetchFxRates(base, signal, { needed = [], fetchImpl = (...a) => platform.http.fetch(...a), now = Date.now } = {}) {
  const hit = cache.get(base)
  if (hit && now() - hit.at < TTL_MS) return { base, toBase: hit.toBase, source: 'live', asOf: hit.asOf }

  try {
    let rates
    try {
      rates = await request(base, CURRENCIES.filter((c) => c !== base), { signal, fetchImpl })
    } catch (e) {
      const narrow = [...new Set(needed)].filter((c) => c !== base && CURRENCIES.includes(c))
      if (!(e.status >= 400 && e.status < 500) || !narrow.length) throw e
      rates = await request(base, narrow, { signal, fetchImpl }) // one unsupported code must not sink the whole request
    }
    cache.set(base, { at: now(), ...rates })
    return { base, toBase: rates.toBase, source: 'live', asOf: rates.asOf }
  } catch (e) {
    if (e.name === 'AbortError') throw e
    if (hit) return { base, toBase: hit.toBase, source: 'live', stale: true, asOf: hit.asOf }
    throw e
  }
}
