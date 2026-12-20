import { useCallback, useEffect, useRef, useState } from 'react'
import { platform } from '../../platform/index.js'
import { activity } from '../../core/lib/activity.js'
import { normalizeWeights, REBUILD_DRIFT, syntheticBackcast, weightsDrift } from '../../core/lib/backcast.js'
import { fetchBackcast } from '../../core/services/backcast.js'

const KEY = 'jarvis.history.backcast.v1'
const RETRY_SIMULATED_AFTER_MS = 15 * 60_000

function load() {
  try {
    const d = JSON.parse(platform.storage.getItem(KEY))
    const valid = d && Array.isArray(d.points) && d.points.length > 1 && d.points.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0)
    return valid && (d.method === 'market-model' || d.method === 'simulated') ? d : null
  } catch {
    return null
  }
}

/**
 * The estimated (back-calculated) history behind the chart. Built once from real market series (or, when
 * those are unreachable, a labelled simulation), stored relative to today's value, and rebuildable on demand.
 * Never touches the recorded history - it only fills the time BEFORE the first recorded point.
 */
export function useBackcast({ netWorth, byClass, ready, enabled }) {
  const [state, setState] = useState(() => ({ data: load(), generating: false }))
  const busy = useRef(false)
  const triedSimulatedRetry = useRef(false)
  const latest = useRef({})
  latest.current = { netWorth, byClass }

  const generate = useCallback(async () => {
    const { netWorth: total, byClass: classes } = latest.current
    const weights = normalizeWeights(classes)
    if (busy.current || !weights) return
    busy.current = true
    const done = activity.begin('HISTORY')
    setState((s) => ({ ...s, generating: true }))
    const now = Date.now()
    let data = null
    try {
      data = await fetchBackcast({ weights, now })
    } catch {
      /* fall through to the labelled simulation */
    }
    if (!data?.ok) data = { ok: true, method: 'simulated', generatedAt: now, weights, ...syntheticBackcast({ weights, now, seed: Math.round(total) }) }
    try {
      platform.storage.setItem(KEY, JSON.stringify(data))
    } catch {
      /* keep it in memory */
    }
    busy.current = false
    done()
    setState({ data, generating: false })
  }, [])

  // An estimate built for a very different allocation than today's (e.g. before an import) is misleading: rebuild it.
  const drifted = !!state.data && weightsDrift(state.data.weights, normalizeWeights(byClass)) > REBUILD_DRIFT

  // Build automatically once there is a value to anchor on (and retry once if only a simulation could be made).
  useEffect(() => {
    if (!enabled || !ready || !(netWorth > 0) || state.generating) return
    const d = state.data
    const staleSimulation = d?.method === 'simulated' && Date.now() - d.generatedAt > RETRY_SIMULATED_AFTER_MS && !triedSimulatedRetry.current
    if (!d || staleSimulation || drifted) {
      if (staleSimulation) triedSimulatedRetry.current = true
      generate()
    }
  }, [enabled, ready, netWorth > 0, state.data, state.generating, drifted, generate]) // eslint-disable-line react-hooks/exhaustive-deps

  return { data: state.data, generating: state.generating, rebuild: generate }
}
