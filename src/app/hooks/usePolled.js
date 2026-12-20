import { useCallback, useEffect, useRef, useState } from 'react'
import { activity } from '../../core/lib/activity.js'
import { usePollLoop } from './usePollLoop.js'

/**
 * Runs `fetcher(signal)` on mount, whenever `key` changes, and every `intervalMs` (shared poll loop: backoff on failure, paused while hidden).
 * status: loading -> ready | error ; a failed refresh after a success becomes 'stale' (old data kept).
 */
export function usePolled(fetcher, key, intervalMs, label = 'FEED') {
  const [state, setState] = useState({ data: null, status: 'loading', error: null, updatedAt: null })
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const inflight = useRef(null)

  /** @returns {Promise<boolean>} whether the fetch succeeded */
  const refresh = useCallback(async () => {
    inflight.current?.abort()
    const controller = new AbortController()
    inflight.current = controller
    const done = activity.begin(label)
    try {
      const data = await fetcherRef.current(controller.signal)
      if (controller.signal.aborted) return true
      setState({ data, status: 'ready', error: null, updatedAt: Date.now() })
      return true
    } catch (e) {
      if (e.name === 'AbortError' || controller.signal.aborted) return true
      setState((s) => ({ ...s, status: s.data ? 'stale' : 'error', error: e.message }))
      return false
    } finally {
      done()
    }
  }, [label])

  usePollLoop(refresh, intervalMs, [key])
  useEffect(() => () => inflight.current?.abort(), [])

  return { ...state, refresh }
}
