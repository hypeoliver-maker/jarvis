import { createContext, Fragment, useContext, useMemo } from 'react'
import { usePortfolios } from '../hooks/usePortfolios.js'
import { useFinnhub } from '../hooks/useFinnhub.js'
import { usePriceFeed } from '../hooks/usePriceFeed.js'
import { useBackcast } from '../hooks/useBackcast.js'
import { useTickerRepair } from '../hooks/useTickerRepair.js'
import { useNetWorthHistory } from '../hooks/useNetWorthHistory.js'
import { configureFormat } from '../../core/lib/format.js'
import { buildAssetRows } from '../../core/lib/assets.js'
import { valueAll } from '../../core/lib/valuation.js'
import { useSettings } from './SettingsContext.jsx'

// One provider composes profile + state + live prices + valuation + history so every zone and the
// command terminal read the same numbers.

const PortfolioContext = createContext(null)

export function PortfolioProvider({ children }) {
  const { settings } = useSettings()
  const { portfolios, profile, actions } = usePortfolios()
  const { baseCurrency, locale } = profile

  // Number/date formatting is module-level state (core/lib/format.js): set it before anything below renders.
  configureFormat({ locale, currency: baseCurrency })

  const allHoldings = useMemo(() => portfolios.flatMap((p) => p.holdings), [portfolios])
  // Saving/removing the Finnhub key changes resetKey, which re-fetches all prices immediately.
  const fh = useFinnhub()
  const feed = usePriceFeed(allHoldings, { base: baseCurrency, intervalMs: settings.refreshSec * 1000, resetKey: fh.key })

  const valuation = useMemo(() => valueAll(portfolios, feed.quotes, feed.fx), [portfolios, feed.quotes, feed.fx])

  // Changes only when the user edits balances/positions (not on price ticks).
  const inputsSig = useMemo(() => JSON.stringify(portfolios.map((p) => [p.balances, p.holdings.map((h) => [h.id, h.quantity])])), [portfolios])
  const history = useNetWorthHistory({
    netWorth: valuation.netWorth,
    byPortfolio: valuation.byPortfolio,
    ready: feed.status !== 'loading' && valuation.unpricedCount === 0,
    inputsSig,
  })

  const backcast = useBackcast({
    netWorth: valuation.netWorth,
    byClass: valuation.byClass,
    ready: feed.status !== 'loading' && valuation.unpricedCount === 0,
    enabled: settings.estimatedHistory,
  })

  // Positions with "no price" or only a file value get a working Yahoo ticker (any account), once the first fetch has settled.
  const repaired = useTickerRepair({ portfolios, valuation, quotes: feed.quotes, ready: feed.status !== 'loading', retarget: actions.retargetHoldings })

  // Every position and balance as one flat list (the table and breakdown views read this).
  const assets = useMemo(() => buildAssetRows(valuation), [valuation])

  const value = useMemo(() => ({ portfolios, profile, actions, feed, valuation, assets, history, backcast, finnhub: fh, repaired }), [portfolios, profile, actions, feed, valuation, assets, history, backcast, fh, repaired])

  // Components format money/dates through the module-level config, so a currency or locale change re-mounts the tree
  // below (rare: only from Settings) instead of threading the profile through every formatter call.
  return (
    <PortfolioContext.Provider value={value}>
      <Fragment key={`${baseCurrency}|${locale}`}>{children}</Fragment>
    </PortfolioContext.Provider>
  )
}

export function usePortfolioContext() {
  const ctx = useContext(PortfolioContext)
  if (!ctx) throw new Error('usePortfolioContext must be used inside <PortfolioProvider>')
  return ctx
}
