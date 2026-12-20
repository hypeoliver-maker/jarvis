// "Is JARVIS really connected and pulling live prices?" - answered from what the feeds actually returned,
// not from a decorative flag. Pure: the UI hook feeds it the current state and a clock.

const MIN_STALE_MS = 3 * 60_000
const STALE_FACTOR = 3 // data older than 3 refresh intervals (min 3 min) counts as stale

const HEALTH = {
  live: { label: 'LIVE', tone: 'gain' },
  partial: { label: 'PARTIAL', tone: 'warn' },
  stale: { label: 'STALE', tone: 'warn' },
  connecting: { label: 'CONNECTING', tone: 'arc' },
  nodata: { label: 'NO DATA', tone: 'loss' },
  offline: { label: 'OFFLINE', tone: 'loss' },
}

export function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  return `${Math.floor(s / 3600)}h`
}

const PROVIDER_LABEL = { finnhub: 'Finnhub', yahoo: 'Yahoo', coingecko: 'CoinGecko' }

/**
 * @param {object} p
 * @param {number} p.now
 * @param {boolean} p.online                       navigator.onLine
 * @param {number} p.refreshMs                     configured refresh interval
 * @param {{status: string, lastUpdated: number|null, quotes: Record<string, object>}} p.feed   price feed (usePriceFeed)
 * @param {{status: string, updatedAt: number|null}} p.movers                                  watchlist feed (usePolled)
 * @param {boolean} p.marketsOpen                  any exchange currently in regular hours
 * @returns {{ level: keyof typeof HEALTH, label: string, tone: string, detail: string,
 *             checks: {id: string, label: string, state: 'ok'|'warn'|'bad'|'idle', text: string}[] }}
 */
export function assessDataHealth({ now, online, refreshMs, feed, movers, marketsOpen }) {
  const staleMs = Math.max(MIN_STALE_MS, refreshMs * STALE_FACTOR)
  const quotes = Object.values(feed.quotes ?? {})
  const fresh = quotes.filter((q) => q.live)
  const hasPositions = feed.status !== 'idle'
  const providers = [...new Set(fresh.map((q) => PROVIDER_LABEL[q.provider]).filter(Boolean))]
  const newestTrade = Math.max(0, ...fresh.filter((q) => q.provider !== 'coingecko').map((q) => q.asOf ?? 0))

  // --- individual links -----------------------------------------------------------------------------------------
  const feedAge = feed.lastUpdated ? now - feed.lastUpdated : null
  const moversAge = movers.updatedAt ? now - movers.updatedAt : null

  let prices
  if (!hasPositions) prices = { state: 'idle', text: 'no live positions' }
  else if (feed.lastUpdated == null) prices = feed.status === 'error' ? { state: 'bad', text: 'unreachable' } : { state: 'idle', text: 'connecting' }
  else if (feed.status === 'error') prices = { state: 'bad', text: `no quotes, last try ${ago(feedAge)} ago` }
  else if (feedAge > staleMs) prices = { state: 'warn', text: `stale, ${ago(feedAge)} old` }
  else if (feed.status === 'partial') prices = { state: 'warn', text: `${fresh.length}/${quotes.length} quotes · ${ago(feedAge)} ago` }
  else prices = { state: 'ok', text: `${fresh.length}/${quotes.length} quotes · ${ago(feedAge)} ago` }

  let watch
  if (movers.status === 'error') watch = { state: 'bad', text: 'unreachable' }
  else if (moversAge == null) watch = { state: 'idle', text: 'connecting' }
  else if (movers.status === 'stale') watch = { state: 'warn', text: `refresh failing, ${ago(moversAge)} old` }
  else if (moversAge > staleMs) watch = { state: 'warn', text: `stale, ${ago(moversAge)} old` }
  else watch = { state: 'ok', text: `${ago(moversAge)} ago` }

  const checks = [
    { id: 'network', label: 'NETWORK', state: online ? 'ok' : 'bad', text: online ? 'connected' : 'no connection' },
    { id: 'prices', label: 'PRICES', ...prices },
    { id: 'movers', label: 'MOVERS', ...watch },
  ]

  // --- overall level --------------------------------------------------------------------------------------------
  const active = [prices, watch].filter((c) => c.state !== 'idle')
  let level
  if (!online) level = 'offline'
  else if (!active.length) level = 'connecting'
  else if (active.every((c) => c.state === 'bad')) level = 'nodata'
  else if (active.some((c) => c.state === 'bad') || feed.status === 'partial') level = 'partial'
  else if (active.some((c) => c.state === 'warn')) level = 'stale'
  else level = 'live'

  // --- one-line detail: what is failing when something is, otherwise a summary of the healthy feed --------------------
  const parts = []
  if (level === 'offline') parts.push('NO NETWORK')
  else if (level === 'live' || level === 'connecting') {
    if (feedAge != null && hasPositions) parts.push(`PRICES ${ago(feedAge)} AGO`)
    else if (moversAge != null) parts.push(`QUOTES ${ago(moversAge)} AGO`)
    if (providers.length) parts.push(providers.join(' + '))
    else if (moversAge != null) parts.push('YAHOO')
    if (level === 'live' && !marketsOpen) parts.push('MARKETS CLOSED')
    else if (level === 'live' && newestTrade) parts.push(`LAST TRADE ${ago(now - newestTrade)} AGO`)
  } else {
    for (const c of checks) if (c.state === 'warn' || c.state === 'bad') parts.push(`${c.label} ${c.text}`)
  }

  return { level, ...HEALTH[level], detail: parts.join(' · ').toUpperCase() || 'AWAITING FIRST SYNC', checks }
}
