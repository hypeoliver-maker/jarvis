import { useMemo } from 'react'
import { assessDataHealth } from '../../core/lib/dataHealth.js'
import { marketStatus } from '../../core/lib/markets.js'
import { useMarketData } from '../context/MarketDataContext.jsx'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { useClock } from './useClock.js'
import { useOnline } from './useOnline.js'

/** Are we connected and actually receiving fresh prices? See core/lib/dataHealth.js. Re-evaluated every second. */
export function useDataHealth() {
  const now = useClock()
  const online = useOnline()
  const { feed } = usePortfolioContext()
  const { movers } = useMarketData()
  const { settings } = useSettings()

  return useMemo(
    () =>
      assessDataHealth({
        now: now.getTime(),
        online,
        refreshMs: settings.refreshSec * 1000,
        feed,
        movers,
        marketsOpen: marketStatus(now, settings.exchanges).some((m) => m.open),
      }),
    [now, online, settings.refreshSec, settings.exchanges, feed, movers],
  )
}
