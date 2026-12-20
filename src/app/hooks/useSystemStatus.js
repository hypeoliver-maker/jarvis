import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { useMarketData } from '../context/MarketDataContext.jsx'
import { useDataHealth } from './useDataHealth.js'

/** Overall health (online / degraded / offline) for the top bar and the AI core, derived from the real feed results. */
export function useSystemStatus() {
  const { finnhub } = usePortfolioContext()
  const { news } = useMarketData()
  const health = useDataHealth()

  if (health.level === 'offline') return { level: 'offline', label: 'OFFLINE', detail: 'No network connection' }
  if (finnhub.hasKey && finnhub.state.status === 'invalid') return { level: 'degraded', label: 'DEGRADED', detail: 'Finnhub rejected the API key' }
  if (health.level === 'nodata' || health.level === 'partial' || health.level === 'stale') {
    return { level: 'degraded', label: 'DEGRADED', detail: `Market data ${health.label.toLowerCase()}: ${health.detail.toLowerCase()}` }
  }
  if (news.status === 'error') return { level: 'degraded', label: 'DEGRADED', detail: 'News feeds are failing' }
  return { level: 'online', label: 'ONLINE', detail: 'All systems nominal' }
}
