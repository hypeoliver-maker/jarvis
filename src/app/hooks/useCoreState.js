import { useCallback, useSyncExternalStore } from 'react'
import { activity } from '../../core/lib/activity.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { useClock } from './useClock.js'
import { useSystemStatus } from './useSystemStatus.js'

// What the AI core's animation shows, derived from what the app is REALLY doing (offline > alert > thinking > syncing > idle).
const CORE_MODES = {
  offline: { label: 'OFFLINE', c1: '#ff4d6a', c2: '#ff9aa9' },
  alert: { label: 'ALERT', c1: '#ffb547', c2: '#ff4d6a' },
  thinking: { label: 'ANALYZING', c1: '#38e1ff', c2: '#ff2bd6' },
  scanning: { label: 'SYNCING', c1: '#38e1ff', c2: '#7df3ff' },
  idle: { label: 'IDLE', c1: '#38e1ff', c2: '#1c7e93' },
}

export function useCoreState() {
  const status = useSystemStatus()
  const act = useSyncExternalStore(activity.subscribe, activity.getSnapshot)
  const { feed } = usePortfolioContext()
  const { settings } = useSettings()
  const now = useClock()

  let mode = 'idle'
  if (status.level === 'offline') mode = 'offline'
  else if (status.level === 'degraded') mode = 'alert'
  else if (act.pulse) mode = 'thinking'
  else if (act.busy > 0) mode = 'scanning'

  // Progress toward the next price refresh: a real countdown, drawn as the outer ring.
  const interval = settings.refreshSec * 1000
  const elapsed = feed.lastUpdated ? now.getTime() - feed.lastUpdated : 0
  const progress = feed.lastUpdated ? Math.min(1, Math.max(0, elapsed / interval)) : 0
  const nextIn = feed.lastUpdated ? Math.max(0, Math.round((interval - elapsed) / 1000)) : null
  // The same countdown as a function of time, so the ring can be drawn every frame rather than once per clock tick.
  const lastUpdated = feed.lastUpdated
  const progressAt = useCallback((t) => (lastUpdated ? Math.min(1, Math.max(0, (t - lastUpdated) / interval)) : 0), [lastUpdated, interval])

  return { mode, ...CORE_MODES[mode], progress, progressAt, nextIn }
}
