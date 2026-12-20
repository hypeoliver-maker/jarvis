import { useEffect, useRef, useState } from 'react'
import { repairTargets } from '../../core/lib/repair.js'
import { findFixes } from '../../core/services/prices/repair.js'

/**
 * Once the first price fetch has settled, checks every position in ALL accounts that shows "no price", only holds an imported file value,
 * or is priced with a ticker that contradicts what the file described - and either ties it to the right live instrument (evidence-checked,
 * see core/services/prices/resolve.js) or records why it cannot be identified (shown as UNRESOLVED). Each position is tried once per
 * session, or again when Yahoo could not be reached. Returns the positions it switched to a live ticker: [{ holdingId, ticker }].
 */
export function useTickerRepair({ portfolios, valuation, quotes, ready, retarget }) {
  const tried = useRef(new Set())
  const [repaired, setRepaired] = useState([])

  useEffect(() => {
    if (!ready) return
    const todo = repairTargets(portfolios, valuation, quotes).filter((t) => !tried.current.has(t.holdingId))
    if (!todo.length) return
    todo.forEach((t) => tried.current.add(t.holdingId))
    const ctrl = new AbortController()
    findFixes(todo, { signal: ctrl.signal }).then(({ fixes, retry }) => {
      retry.forEach((id) => tried.current.delete(id))
      if (ctrl.signal.aborted || !fixes.length) return
      retarget(fixes)
      setRepaired((cur) => [...cur, ...fixes.filter((f) => f.ticker).map((f) => ({ holdingId: f.holdingId, ticker: f.ticker }))])
    })
    return () => ctrl.abort()
  }, [portfolios, valuation, quotes, ready, retarget])

  return repaired
}
