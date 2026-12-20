// A synthetic portfolio for testing and evaluating the AI layer (terminal/ai.js). Invented numbers, no personal data.
// It is deliberately awkward: four accounts, three currencies, a crypto wallet, a snapshot-priced fund, a position that could not be
// matched to a ticker (unpriced), a position with no cost basis, and a holding that is far bigger than the rest.
// Not used by the app.

import { valueAll } from '../core/lib/valuation.js'
import { parseTargets } from '../core/lib/rebalance.js'
import { sanitizePortfolios } from '../core/store/sanitize.js'

export const RATES = { base: 'DKK', toBase: { DKK: 1, EUR: 7.46, USD: 6.9 } }
export const NOW = Date.UTC(2026, 8, 21, 12, 0, 0)

const y = (providerId, name, assetClass, currency, quantity, avgCost) => ({ providerId, name, assetClass, currency, quantity, avgCost, source: 'yahoo' })

export const portfolios = sanitizePortfolios(
  [
    {
      id: 'broker-one',
      name: 'Broker One',
      kind: 'brokerage',
      balances: { cash: 25_000 },
      holdings: [
        y('AAPL', 'Apple Inc.', 'stock', 'USD', 40, 150),
        y('MSFT', 'Microsoft Corp.', 'stock', 'USD', 25, 300),
        y('NVDA', 'NVIDIA Corp.', 'stock', 'USD', 60, 90),
        y('NOVO-B.CO', 'Novo Nordisk B', 'stock', 'DKK', 120, 700),
        y('MAERSK-A.CO', 'A.P. Møller - Mærsk A', 'stock', 'DKK', 2, 12_000),
        y('SXR8.DE', 'iShares Core S&P 500 UCITS ETF USD (Acc)', 'etf', 'EUR', 80, 480),
      ],
    },
    {
      id: 'horizon',
      name: 'Horizon Portfolio',
      kind: 'brokerage',
      balances: {},
      holdings: [
        y('VWCE.DE', 'Vanguard FTSE All-World UCITS ETF', 'etf', 'EUR', 150, 105),
        y('IMAE.AS', 'iShares Core MSCI Europe UCITS ETF', 'etf', 'EUR', 300, 32),
        { providerId: 'Brightwater Indeks - Alle Markeder A5', name: 'Brightwater Indeks - Alle Markeder A5', assetClass: 'etf', currency: 'DKK', quantity: 500, source: 'manual', manualPrice: 250, avgCost: 210, importedAt: NOW - 3 * 86_400_000, unresolved: 'no listing found that is shown to be this fund' },
        y('NSG-XX', 'Nord.Shipping Grp', 'stock', 'DKK', 300, 190), // no quote: unpriced
      ],
    },
    {
      id: 'crypto-wallet',
      name: 'Crypto Wallet',
      kind: 'crypto',
      balances: {},
      holdings: [
        { providerId: 'bitcoin', name: 'Bitcoin', assetClass: 'crypto', currency: 'USD', quantity: 0.35, avgCost: 42_000, source: 'coingecko' },
        { providerId: 'ethereum', name: 'Ethereum', assetClass: 'crypto', currency: 'USD', quantity: 4, source: 'coingecko' }, // no cost basis
      ],
    },
    { id: 'pension', name: 'Pension', kind: 'pension', balances: { etf: 400_000, cash: 20_000 }, holdings: [] },
    { id: 'savings', name: 'Savings', kind: 'bank', balances: { cash: 150_000 }, holdings: [] },
  ],
  'DKK',
)

const q = (price, prevClose, currency) => ({ price, prevClose, currency, live: true, provider: 'yahoo', asOf: NOW - 60_000 })
export const QUOTES = {
  'yahoo:AAPL': q(228, 224, 'USD'),
  'yahoo:MSFT': q(430, 436, 'USD'),
  'yahoo:NVDA': q(180, 171, 'USD'),
  'yahoo:NOVO-B.CO': q(760, 771, 'DKK'),
  'yahoo:MAERSK-A.CO': q(11_400, 11_650, 'DKK'),
  'yahoo:SXR8.DE': q(575, 573, 'EUR'),
  'yahoo:VWCE.DE': q(138, 137, 'EUR'),
  'yahoo:IMAE.AS': q(36.5, 36.7, 'EUR'),
  'coingecko:bitcoin:USD': { ...q(65_000, 66_500, 'USD'), provider: 'coingecko' },
  'coingecko:ethereum:USD': { ...q(3_200, 3_150, 'USD'), provider: 'coingecko' },
}

export const valuation = valueAll(portfolios, QUOTES, RATES)

const day = 86_400_000
/** Recorded net-worth history: one point a day for 40 days, ending at today's value. */
export const historyPoints = Array.from({ length: 41 }, (_, i) => {
  const age = 40 - i
  const wobble = 1 + Math.sin(i / 3) * 0.012 - age * 0.0008
  return { t: NOW - age * day, v: Math.round(valuation.netWorth * wobble), p: {} }
})

export const market = {
  movers: { status: 'ok', data: { rows: [
    { symbol: 'NVDA', name: 'NVIDIA', price: 180, currency: 'USD', changePct: 0.0526 },
    { symbol: 'AAPL', name: 'Apple', price: 228, currency: 'USD', changePct: 0.0179 },
    { symbol: 'TSLA', name: 'Tesla', price: 410, currency: 'USD', changePct: -0.031 },
    { symbol: 'MSFT', name: 'Microsoft', price: 430, currency: 'USD', changePct: -0.0138 },
  ] } },
  news: { status: 'ok', data: { items: [
    { title: 'Central bank holds rates steady, signals patience', source: 'Wire' },
    { title: 'Chipmakers rally as AI demand outlook improves', source: 'Wire' },
    { title: 'Shipping rates ease for a third week', source: 'Wire' },
  ] } },
  events: { status: 'ok', data: { events: [{ date: '2026-09-24', symbol: 'NKE', kind: 'earnings', detail: '' }, { date: '2026-09-30', symbol: 'AAPL', kind: 'dividend', detail: '0.25 USD' }] } },
}

export const targets = parseTargets({ stock: '30', etf: '50', crypto: '5', cash: '15' })

/** What the price feed reported (usePriceFeed): everything fetched a couple of minutes ago, live exchange rates. */
export const feed = { status: 'live', lastUpdated: NOW - 120_000, fxSource: 'live' }

/** The terminal context askAi() receives. */
export const context = { valuation, portfolios, ...market, markets: [], targets, historyPoints, now: NOW, feed }

/**
 * The same portfolio with the kinds of trouble real data has: positions whose stored class contradicts how they are priced, prices that are typed or
 * imported instead of live, a market price that is stale, and approximate exchange rates.
 *   classes: { ticker: assetClass }   manual: { ticker: pricePerUnit }   stale: [ticker]
 */
export function messy({ classes = { 'VWCE.DE': 'crypto', 'IMAE.AS': 'crypto', TSLA: 'crypto' }, manual = { MSFT: 420 }, stale = ['AAPL'], fxSource = 'fallback' } = {}) {
  const p = structuredClone(portfolios)
  for (const a of p) {
    for (const h of a.holdings) {
      if (classes[h.providerId]) h.assetClass = classes[h.providerId]
      if (manual[h.providerId] != null) Object.assign(h, { source: 'manual', manualPrice: manual[h.providerId], importedAt: NOW - 2 * 86_400_000 })
    }
  }
  const q = { ...QUOTES }
  for (const t of stale) q[`yahoo:${t}`] = { ...q[`yahoo:${t}`], live: false, stale: true }
  const val = valueAll(p, q, RATES)
  return { ...context, portfolios: p, valuation: val, feed: { status: 'partial', lastUpdated: NOW - 3_600_000, fxSource } }
}
