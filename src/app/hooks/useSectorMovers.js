import { useCallback, useEffect, useRef, useState } from 'react'
import { activity } from '../../core/lib/activity.js'
import { usePollLoop } from './usePollLoop.js'
import { fetchYahoo } from '../../core/services/prices/yahoo.js'

/**
 * Quotes for ONE sector at a time (the one on screen). Results are cached per sector, so cycling back to a
 * sector shows it instantly and only re-fetches when its data is older than `intervalMs`. Polling pauses
 * while the tab is hidden.
 */
export function useSectorMovers(sector, intervalMs) {
  const [store, setStore] = useState({}) // sectorId -> { rows, missing, t, status, error }
  const inflight = useRef(new Map())
  const storeRef = useRef(store)
  storeRef.current = store

  /** @returns {Promise<boolean>} whether quotes were loaded */
  const load = useCallback(async (sec) => {
    if (!sec?.tickers || inflight.current.has(sec.id)) return true
    const controller = new AbortController()
    inflight.current.set(sec.id, controller)
    const done = activity.begin('SECTOR')
    setStore((s) => ({ ...s, [sec.id]: { ...s[sec.id], status: s[sec.id]?.rows ? 'refreshing' : 'loading' } }))
    try {
      const { quotes, errors } = await fetchYahoo(sec.tickers.map(([symbol]) => ({ key: symbol, providerId: symbol })), controller.signal)
      if (controller.signal.aborted) return true
      const rows = sec.tickers
        .filter(([symbol]) => quotes[symbol])
        .map(([symbol, name]) => {
          const q = quotes[symbol]
          return { symbol, name, price: q.price, currency: q.currency, changePct: q.prevClose > 0 ? q.price / q.prevClose - 1 : 0 }
        })
        .sort((a, b) => b.changePct - a.changePct)
      const failed = !rows.length
      setStore((s) => ({ ...s, [sec.id]: failed ? { ...s[sec.id], status: s[sec.id]?.rows ? 'stale' : 'error', error: errors[0] ?? 'Quotes unavailable' } : { rows, missing: sec.tickers.length - rows.length, t: Date.now(), status: 'ready', error: null } }))
      return !failed
    } catch (e) {
      if (e.name === 'AbortError') return true
      setStore((s) => ({ ...s, [sec.id]: { ...s[sec.id], status: s[sec.id]?.rows ? 'stale' : 'error', error: e.message } }))
      return false
    } finally {
      inflight.current.delete(sec.id)
      done()
    }
  }, [])

  // A sector visited recently is served from its cache; only data older than one interval is refetched.
  usePollLoop(
    () => {
      if (!sector?.tickers) return true
      const entry = storeRef.current[sector.id]
      return entry?.t && Date.now() - entry.t <= intervalMs ? true : load(sector)
    },
    intervalMs,
    [sector?.id],
  )

  useEffect(() => {
    const running = inflight.current
    return () => running.forEach((c) => c.abort())
  }, [])

  return sector?.tickers ? store[sector.id] ?? { status: 'loading' } : null
}
