import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePollLoop } from './usePollLoop.js'
import { activity } from '../../core/lib/activity.js'
import { fallbackRates } from '../../core/services/prices/fx.js'
import { buildRequests, fetchMarketData } from '../../core/services/prices/index.js'

const DEFAULT_INTERVAL_MS = 60_000

/**
 * Polls live quotes + FX for a flat list of holdings.
 * Re-fetches when the *set of symbols/currencies* (or `resetKey`, e.g. a changed API key) changes -
 * not on quantity edits - and every `intervalMs`, through the shared poll loop (backs off while failing, pauses while the tab
 * is hidden - which keeps rate-limited providers such as Finnhub from being called for nobody).
 */
export function usePriceFeed(holdings, { base, intervalMs = DEFAULT_INTERVAL_MS, resetKey = '' } = {}) {
  const [feed, setFeed] = useState({
    quotes: {},
    fx: fallbackRates(base),
    status: 'loading', // loading | idle | live | partial | error
    errors: [],
    lastUpdated: null,
    finnhub: { status: 'nokey', calls: 0, cached: 0, served: 0 },
  })

  // Newest holdings in a ref so the polling loop doesn't restart on every edit.
  const holdingsRef = useRef(holdings)
  holdingsRef.current = holdings
  const baseRef = useRef(base)
  baseRef.current = base
  const quotesRef = useRef({})
  const inflight = useRef(null)

  const signature = useMemo(
    () => buildRequests(holdings).map((r) => r.key).sort().join('|') + '#' + [...new Set(holdings.map((h) => h.currency))].sort().join(',') + '@' + resetKey + '#' + base,
    [holdings, resetKey, base],
  )

  /** @returns {Promise<boolean>} false when nothing could be priced (the poll loop backs off) */
  const refresh = useCallback(async () => {
    inflight.current?.abort()
    const controller = new AbortController()
    inflight.current = controller
    const done = activity.begin('PRICES')
    try {
      const r = await fetchMarketData(holdingsRef.current, { base: baseRef.current, signal: controller.signal, previous: quotesRef.current })
      if (controller.signal.aborted) return true
      quotesRef.current = r.quotes
      setFeed((f) => ({
        quotes: r.quotes,
        // Keep the last live FX rates rather than dropping to the approximate table on a blip.
        fx: r.fx.source === 'fallback' && f.fx.source === 'live' ? f.fx : r.fx,
        status: r.status,
        errors: r.errors,
        lastUpdated: r.fetchedAt,
        finnhub: r.finnhub,
      }))
      return r.status !== 'error'
    } catch (e) {
      if (e.name === 'AbortError') return true
      setFeed((f) => ({ ...f, status: 'error', errors: [e.message] }))
      return false
    } finally {
      done()
    }
  }, [])

  usePollLoop(refresh, intervalMs, [signature])
  useEffect(() => () => inflight.current?.abort(), [])

  // Rates still in the previous base currency (right after a change) must never be applied: use the approximate table until the refetch lands.
  const fx = feed.fx.base === base ? feed.fx : fallbackRates(base)
  return { ...feed, fx, refresh }
}
