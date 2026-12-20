import { ASSET_CLASSES } from '../config/portfolios.js'

// Pure valuation. Everything is expressed in the base currency using
// rates = { base: 'USD', toBase: { EUR: 1.08, GBP: 1.27, USD: 1, ... } }  (1 unit of X = toBase[X] base units).
//
// A portfolio's value = manual balances (per asset class, already in the base currency) + live-priced positions.
// Day change exists only for positions with a live quote; manual balances have no price history.

export const quoteKey = (h) => (h.source === 'coingecko' ? `coingecko:${h.providerId}:${h.currency}` : `${h.source}:${h.providerId}`)

const rateOf = (rates, cur) => (cur === rates?.base ? 1 : (rates?.toBase?.[cur] ?? null))

export function valueHolding(holding, rawQuote, rates) {
  // A market-data position that could not be shown to be the instrument the file described is not priced: no quote is better than the wrong one.
  const quote = holding.unresolved && holding.source !== 'manual' ? null : rawQuote
  const price = quote?.price ?? (holding.source === 'manual' ? holding.manualPrice : null) ?? null
  const priceCurrency = quote?.currency ?? holding.currency
  const prevClose = quote?.prevClose ?? price
  const fx = rateOf(rates, priceCurrency)
  const priced = price != null && fx != null

  const valueBase = priced ? holding.quantity * price * fx : 0
  const dayChangeBase = priced ? holding.quantity * (price - prevClose) * fx : 0

  // Profit/loss only where a cost basis exists (CSV import). Cost is in the holding's own currency.
  const fxCost = rateOf(rates, holding.currency)
  const costBase = holding.avgCost > 0 && fxCost != null ? holding.quantity * holding.avgCost * fxCost : null
  const pnlBase = priced && costBase != null ? valueBase - costBase : null

  return {
    id: holding.id,
    unresolved: holding.unresolved ?? null,
    label: holding.name || holding.providerId,
    assetClass: holding.assetClass,
    quantity: holding.quantity,
    symbol: holding.providerId,
    price,
    priceCurrency,
    priced,
    provider: quote?.provider ?? (holding.source === 'manual' && priced ? 'manual' : null), // finnhub | yahoo | coingecko | manual
    stale: !!quote?.stale,
    quoteAsOf: quote?.asOf ?? null, // when the market data was last traded/updated (a market price only)
    valueBase,
    dayChangeBase,
    dayChangePct: priced && prevClose > 0 ? price / prevClose - 1 : null, // in the quote's own currency
    snapshotAt: holding.source === 'manual' ? holding.importedAt ?? null : null,
    costBase,
    pnlBase,
    pnlPct: pnlBase != null && costBase > 0 ? pnlBase / costBase : null,
  }
}

const emptyClasses = () => Object.fromEntries(ASSET_CLASSES.map((c) => [c, 0]))
const ratio = (change, current) => (current - change > 0 ? change / (current - change) : null)

export function valuePortfolio(portfolio, quotes, rates) {
  const positions = portfolio.holdings.map((h) => valueHolding(h, quotes?.[quoteKey(h)], rates))

  const byClass = emptyClasses()
  for (const c of ASSET_CLASSES) byClass[c] += portfolio.balances?.[c] ?? 0
  for (const p of positions) byClass[p.assetClass] += p.valueBase

  const trackedValue = positions.reduce((s, p) => s + p.valueBase, 0)
  const dayChange = positions.reduce((s, p) => s + p.dayChangeBase, 0)
  // Day change only exists for positions with a market price. A file snapshot / typed price has no history,
  // so it must not count as "0.00% today" - it is simply n/a.
  const livePositions = positions.filter((p) => p.priced && p.provider !== 'manual')
  const liveValue = livePositions.reduce((s, p) => s + p.valueBase, 0)
  const total = ASSET_CLASSES.reduce((s, c) => s + byClass[c], 0)

  // P&L over the positions that have a cost basis (a partial picture if only some do).
  const withCost = positions.filter((p) => p.pnlBase != null)
  const costBasis = withCost.reduce((s, p) => s + p.costBase, 0)
  const pnl = withCost.reduce((s, p) => s + p.pnlBase, 0)

  return {
    id: portfolio.id,
    name: portfolio.name,
    kind: portfolio.kind,
    note: portfolio.note,
    accent: portfolio.accent,
    total,
    byClass,
    balances: Object.fromEntries(ASSET_CLASSES.map((c) => [c, portfolio.balances?.[c] ?? 0])), // the typed part of byClass (the rest is positions)
    positions,
    trackedCount: positions.length,
    unpricedCount: positions.filter((p) => !p.priced).length,
    staleCount: positions.filter((p) => p.stale).length,
    trackedValue,
    liveCount: livePositions.length,
    liveValue,
    dayChange,
    dayChangePct: livePositions.length ? ratio(dayChange, liveValue) : null, // relative to live-priced positions only
    costCount: withCost.length,
    costBasis,
    pnl,
    pnlPct: costBasis > 0 ? pnl / costBasis : null,
  }
}

export function valueAll(portfolios, quotes, rates) {
  const byPortfolio = portfolios.map((p) => valuePortfolio(p, quotes, rates))

  const netWorth = byPortfolio.reduce((s, p) => s + p.total, 0)
  const trackedValue = byPortfolio.reduce((s, p) => s + p.trackedValue, 0)
  const dayChange = byPortfolio.reduce((s, p) => s + p.dayChange, 0)

  const byClass = emptyClasses()
  for (const p of byPortfolio) for (const c of ASSET_CLASSES) byClass[c] += p.byClass[c]

  return {
    baseCurrency: rates?.base ?? null,
    netWorth,
    byClass,
    allocation: ASSET_CLASSES.map((assetClass) => ({
      assetClass,
      value: byClass[assetClass],
      weight: netWorth > 0 ? byClass[assetClass] / netWorth : 0,
    })),
    trackedCount: byPortfolio.reduce((s, p) => s + p.trackedCount, 0),
    liveCount: byPortfolio.reduce((s, p) => s + p.liveCount, 0),
    liveValue: byPortfolio.reduce((s, p) => s + p.liveValue, 0),
    unpricedCount: byPortfolio.reduce((s, p) => s + p.unpricedCount, 0),
    staleCount: byPortfolio.reduce((s, p) => s + p.staleCount, 0),
    trackedValue,
    dayChange,
    dayChangePct: byPortfolio.some((p) => p.liveCount) ? ratio(dayChange, byPortfolio.reduce((s, p) => s + p.liveValue, 0)) : null,
    byPortfolio,
  }
}
