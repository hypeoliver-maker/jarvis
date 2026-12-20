import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { platform } from '../../platform/index.js'
import { alertLevel, buildAlerts } from '../../core/lib/alerts.js'
import { useClock } from '../hooks/useClock.js'
import { useMarketData } from './MarketDataContext.jsx'
import { useSettings } from './SettingsContext.jsx'

// Macro & market-crash alerts for the whole app: the pure engine (core/lib/alerts.js) run over the live news headlines,
// the market sentinels and the commodity moves, plus what the user has acknowledged or dismissed.
//
//   acknowledged - "I have seen it": stops the flashing, the alert stays listed until it ages out
//   dismissed    - hidden until it ages out of the feed; remembered across reloads (for 24 h)

const AlertsContext = createContext(null)

const KEY = 'jarvis.alerts.dismissed.v1'
const DISMISS_TTL_MS = 24 * 3_600_000
const TEST_ID = 'test:critical'

function loadDismissed() {
  try {
    const raw = JSON.parse(platform.storage.getItem(KEY)) ?? {}
    const now = Date.now()
    return Object.fromEntries(Object.entries(raw).filter(([, t]) => Number.isFinite(t) && now - t < DISMISS_TTL_MS))
  } catch {
    return {}
  }
}

export function AlertsProvider({ children }) {
  const { settings } = useSettings()
  const { news, commodities, sentinels } = useMarketData()
  const now = useClock() // one tick a second is plenty: alerts age out by the hour
  const [dismissed, setDismissed] = useState(loadDismissed)
  const [acked, setAcked] = useState(() => new Set())
  const [test, setTest] = useState(null) // a synthetic alert so the flashing can be seen on demand

  const { enabled, minSeverity } = settings.alerts
  const newsItems = news.data?.items
  const commodityRows = commodities.data?.rows
  const sentinelRows = sentinels.data?.rows
  const minute = Math.floor(now.getTime() / 60_000) // recompute at most once a minute (ages, windows)

  const detected = useMemo(
    () => (enabled ? buildAlerts({ news: newsItems, sentinels: sentinelRows, commodities: commodityRows }, Date.now(), minSeverity) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `minute` re-runs the time windows without re-running per second
    [enabled, newsItems, sentinelRows, commodityRows, minSeverity, minute],
  )

  const alerts = useMemo(() => [...(test ? [test] : []), ...detected].filter((a) => !dismissed[a.id]), [detected, test, dismissed])
  const unacked = alerts.filter((a) => a.severity === 'critical' && !acked.has(a.id))

  const persist = (next) => {
    try {
      platform.storage.setItem(KEY, JSON.stringify(next))
    } catch {
      /* dismissals last for this session only */
    }
  }
  const dismiss = useCallback((id) => {
    if (id === TEST_ID) return setTest(null)
    setDismissed((d) => {
      const next = { ...d, [id]: Date.now() }
      persist(next)
      return next
    })
  }, [])
  const acknowledge = useCallback((ids) => setAcked((s) => new Set([...s, ...ids])), [])
  const restoreDismissed = useCallback(() => {
    setDismissed({})
    persist({})
  }, [])
  const fireTest = useCallback(() => {
    setAcked((s) => {
      const n = new Set(s)
      n.delete(TEST_ID)
      return n
    })
    setTest({ id: TEST_ID, kind: 'test', severity: 'critical', category: 'market', title: 'TEST ALERT - this is what a critical warning looks like', detail: 'Nothing has happened. Dismiss it to clear.', source: 'JARVIS', url: null, t: Date.now() })
  }, [])

  const value = useMemo(
    () => ({
      enabled,
      alerts,
      level: alertLevel(alerts),
      unacked,
      dismissedCount: Object.keys(dismissed).length,
      lastCheck: Math.max(news.updatedAt ?? 0, sentinels.updatedAt ?? 0) || null,
      acknowledge,
      dismiss,
      restoreDismissed,
      fireTest,
      sources: { news: news.status, markets: sentinels.status },
    }),
    [enabled, alerts, unacked, dismissed, news.updatedAt, sentinels.updatedAt, news.status, sentinels.status, acknowledge, dismiss, restoreDismissed, fireTest],
  )
  return <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>
}

export function useAlerts() {
  const ctx = useContext(AlertsContext)
  if (!ctx) throw new Error('useAlerts must be used inside <AlertsProvider>')
  return ctx
}
