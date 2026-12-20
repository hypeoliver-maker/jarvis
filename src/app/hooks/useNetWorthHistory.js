import { useCallback, useEffect, useRef, useState } from 'react'
import { platform } from '../../platform/index.js'
import { compactHistory, sanitizeHistory, shouldRecord } from '../../core/lib/history.js'

const KEY = 'jarvis.history.v1'

function load() {
  try {
    return sanitizeHistory(JSON.parse(platform.storage.getItem(KEY)))
  } catch {
    return []
  }
}

/**
 * Records net worth over time so the main graph has something real to draw.
 * `ready` must be false while prices are still loading/unpriced, otherwise a half-priced
 * portfolio would be logged as a fake dip. `inputsSig` changes whenever balances/positions are edited.
 */
export function useNetWorthHistory({ netWorth, byPortfolio, ready, inputsSig }) {
  const [points, setPoints] = useState(load)
  const latest = useRef({})
  latest.current = { netWorth, byPortfolio, ready, inputsSig, points }
  const lastSig = useRef(null)

  const check = useCallback(() => {
    const { netWorth: v, byPortfolio: bp, ready: ok, inputsSig: sig, points: pts } = latest.current
    if (!ok || (v === 0 && pts.length === 0)) return
    const now = Date.now()
    const inputsChanged = lastSig.current !== null && lastSig.current !== sig
    lastSig.current = sig
    if (!shouldRecord({ last: pts[pts.length - 1], now, inputsChanged })) return
    const p = Object.fromEntries(bp.map((x) => [x.id, x.total]))
    setPoints((cur) => compactHistory([...cur, { t: now, v, p }], now))
  }, [])

  useEffect(() => {
    check()
  }, [netWorth, ready, inputsSig, check])

  useEffect(() => {
    const id = setInterval(check, 60_000)
    return () => clearInterval(id)
  }, [check])

  useEffect(() => {
    try {
      platform.storage.setItem(KEY, JSON.stringify(points))
    } catch {
      /* storage full - history keeps working in memory */
    }
  }, [points])

  return {
    points,
    clear: () => setPoints([]),
    replace: (raw) => setPoints(sanitizeHistory(raw)),
  }
}
