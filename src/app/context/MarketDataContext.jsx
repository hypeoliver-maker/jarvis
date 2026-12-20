import { createContext, useCallback, useContext, useMemo } from 'react'
import { platform } from '../../platform/index.js'
import { usePolled } from '../hooks/usePolled.js'
import { fetchYahoo } from '../../core/services/prices/yahoo.js'
import { fetchNews } from '../../core/services/news.js'
import { fetchEvents } from '../../core/services/events.js'
import { fetchCommodities, fetchSentinels } from '../../core/services/commodities.js'
import { NEWS_SOURCES } from '../../core/config/newsSources.js'
import { usePortfolioContext } from './PortfolioContext.jsx'
import { useSettings } from './SettingsContext.jsx'

// Market data (watchlist movers, headlines, events for tracked tickers, commodities, alert sentinels) shared by the zones and the terminal.

const MarketDataContext = createContext(null)

const NEWS_REFRESH_MS = 5 * 60_000
const EVENTS_REFRESH_MS = 6 * 3_600_000
const EVENTS_CACHE_KEY = 'jarvis.events.v1'
const COMMODITY_MIN_MS = 60_000 // futures move all day, but a minute is plenty and keeps Yahoo happy
const SENTINEL_REFRESH_MS = 2 * 60_000
const NO_SENTINELS = { rows: [] }

async function fetchWatchlist(symbols, signal) {
  const { quotes, errors } = await fetchYahoo(symbols.map((s) => ({ key: s, providerId: s })), signal)
  const rows = Object.entries(quotes)
    .map(([symbol, q]) => ({ symbol, name: q.name, price: q.price, currency: q.currency, changePct: q.prevClose > 0 ? q.price / q.prevClose - 1 : 0 }))
    .sort((a, b) => b.changePct - a.changePct)
  if (symbols.length && !rows.length) throw new Error(errors[0] ?? 'Yahoo unreachable')
  return { rows, missing: symbols.length - rows.length }
}

// The Nasdaq calendar is a lot of requests, so cache the result per symbol set for a few hours.
async function fetchEventsCached(symbols, signal) {
  const sig = [...symbols].sort().join(',')
  try {
    const c = JSON.parse(platform.storage.getItem(EVENTS_CACHE_KEY))
    if (c && c.sig === sig && Date.now() - c.t < EVENTS_REFRESH_MS) return c.data
  } catch {
    /* ignore corrupt cache */
  }
  const data = await fetchEvents(symbols, signal)
  try {
    platform.storage.setItem(EVENTS_CACHE_KEY, JSON.stringify({ sig, t: Date.now(), data }))
  } catch {
    /* cache is optional */
  }
  return data
}

export function MarketDataProvider({ children }) {
  const { settings } = useSettings()
  const { portfolios, feed } = usePortfolioContext()

  // Tickers the user actually holds via Yahoo, so movers/events cover real positions too.
  const held = useMemo(() => [...new Set(portfolios.flatMap((p) => p.holdings).filter((h) => h.source === 'yahoo').map((h) => h.providerId))], [portfolios])
  const symbols = useMemo(() => [...new Set([...settings.watchlist, ...held])], [settings.watchlist, held])
  const symbolsKey = symbols.join(',')

  const newsIds = useMemo(() => NEWS_SOURCES.filter((s) => settings.newsSources[s.id]).map((s) => s.id), [settings.newsSources])
  const newsKey = newsIds.join(',')

  const movers = usePolled((signal) => fetchWatchlist(symbols, signal), symbolsKey, settings.refreshSec * 1000, 'MOVERS')
  const news = usePolled((signal) => fetchNews(newsIds, signal), newsKey, NEWS_REFRESH_MS, 'NEWS')
  const events = usePolled((signal) => fetchEventsCached(symbols, signal), symbolsKey, EVENTS_REFRESH_MS, 'EVENTS')

  const commodityIds = settings.commodities
  const commodities = usePolled((signal) => fetchCommodities(commodityIds, signal), commodityIds.join(','), Math.max(settings.refreshSec * 1000, COMMODITY_MIN_MS), 'COMMODITIES')
  // The alert engine's market sentinels (indices, VIX): only fetched while alerts are on.
  const alertsOn = settings.alerts.enabled
  const sentinels = usePolled((signal) => (alertsOn ? fetchSentinels(signal) : Promise.resolve(NO_SENTINELS)), `sentinels:${alertsOn}`, SENTINEL_REFRESH_MS, 'SENTINELS')

  const refreshAll = useCallback(() => {
    feed.refresh()
    movers.refresh()
    news.refresh()
    commodities.refresh()
  }, [feed, movers, news, commodities])

  const value = useMemo(() => ({ movers, news, events, commodities, sentinels, held: new Set(held), tracked: new Set(symbols), refreshAll }), [movers, news, events, commodities, sentinels, held, symbols, refreshAll])
  return <MarketDataContext.Provider value={value}>{children}</MarketDataContext.Provider>
}

export function useMarketData() {
  const ctx = useContext(MarketDataContext)
  if (!ctx) throw new Error('useMarketData must be used inside <MarketDataProvider>')
  return ctx
}
