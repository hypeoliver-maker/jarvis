import { useEffect, useRef } from 'react'

/**
 * The one polling loop behind every live feed. Runs `run()` now, then again `intervalMs` after each run FINISHES
 * (so runs never pile up behind a slow request), with:
 *   - backoff: after failures the wait doubles (up to 8x), so a dead service is not hammered; one success resets it
 *   - pause while the tab is hidden, and an immediate catch-up when it becomes visible with data older than one interval
 * `run` returns (a promise of) true on success, false on failure. With no `intervalMs` it runs once. It is called via a ref, so it can change freely; the loop
 * restarts only when `deps` change (e.g. the set of symbols).
 */
export function usePollLoop(run, intervalMs, deps = []) {
  const runRef = useRef(run)
  runRef.current = run

  useEffect(() => {
    let timer
    let stopped = false
    let fails = 0
    let lastRun = 0

    const schedule = () => {
      if (!stopped && intervalMs) timer = setTimeout(tick, intervalMs * Math.min(2 ** fails, 8))
    }
    const tick = async () => {
      if (stopped) return
      if (document.hidden) return schedule() // keep the timer alive but do no work
      let ok = false
      try {
        ok = (await runRef.current()) !== false
      } catch {
        ok = false
      }
      if (stopped) return
      fails = ok ? 0 : fails + 1
      lastRun = Date.now()
      schedule()
    }
    const onVisible = () => {
      if (document.hidden || stopped || Date.now() - lastRun < intervalMs) return
      clearTimeout(timer)
      tick()
    }

    tick()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restarts only on the caller's deps + interval
  }, [intervalMs, ...deps])
}
