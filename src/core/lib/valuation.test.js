import { describe, expect, it } from 'vitest'
import { quoteKey, valueAll, valueHolding, valuePortfolio } from './valuation.js'

const rates = { base: 'DKK', toBase: { DKK: 1, USD: 6, EUR: 7.5 } }
const bal = (o = {}) => ({ stock: 0, etf: 0, crypto: 0, cash: 0, ...o })

const nvda = { id: 'a', providerId: 'NVDA', name: 'NVIDIA', assetClass: 'stock', currency: 'USD', quantity: 10, source: 'yahoo' }
const live = (price, prevClose) => ({ price, prevClose, currency: 'USD', live: true })

describe('valueHolding', () => {
  it('converts value and day change to DKK', () => {
    const v = valueHolding(nvda, live(120, 110), rates)
    expect(v.valueBase).toBe(7200) // 10 * 120 * 6
    expect(v.dayChangeBase).toBe(600) // 10 * 10 * 6
    expect(v.priced).toBe(true)
  })

  it('is unpriced (value 0, no invented price) when there is no quote', () => {
    const v = valueHolding(nvda, undefined, rates)
    expect(v.priced).toBe(false)
    expect(v.valueBase).toBe(0)
  })

  it('reuses stale quotes but flags them', () => {
    const v = valueHolding(nvda, { ...live(100, 100), live: false, stale: true }, rates)
    expect(v.valueBase).toBe(6000)
    expect(v.stale).toBe(true)
  })

  it('prices manual holdings from manualPrice with zero day change', () => {
    const v = valueHolding({ ...nvda, source: 'manual', manualPrice: 50 }, undefined, rates)
    expect(v.valueBase).toBe(3000)
    expect(v.dayChangeBase).toBe(0)
  })

  it('marks a missing FX rate unpriced instead of producing NaN', () => {
    const v = valueHolding({ ...nvda, currency: 'JPY' }, { price: 5, prevClose: 5, currency: 'JPY' }, rates)
    expect(v.priced).toBe(false)
    expect(Number.isFinite(v.valueBase)).toBe(true)
  })
})

describe('valuePortfolio / valueAll', () => {
  const portfolios = [
    { id: 'p1', name: 'P1', balances: bal({ etf: 1000, cash: 500 }), holdings: [nvda] },
    { id: 'p2', name: 'P2', balances: bal({ crypto: 800 }), holdings: [] },
    { id: 'p3', name: 'P3', balances: bal(), holdings: [] },
  ]
  const quotes = { [quoteKey(nvda)]: live(120, 110) }

  it('adds manual balances and live positions per asset class', () => {
    const p = valuePortfolio(portfolios[0], quotes, rates)
    expect(p.byClass).toEqual({ stock: 7200, etf: 1000, crypto: 0, cash: 500 })
    expect(p.total).toBe(8700)
    expect(p.dayChange).toBe(600)
    expect(p.dayChangePct).toBeCloseTo(600 / 6600) // vs tracked positions' prior value
  })

  it('has no day change for portfolios without positions', () => {
    const p = valuePortfolio(portfolios[1], quotes, rates)
    expect(p.total).toBe(800)
    expect(p.trackedCount).toBe(0)
    expect(p.dayChange).toBe(0)
    expect(p.dayChangePct).toBeNull()
  })

  it('aggregates net worth exactly and weights sum to 1', () => {
    const all = valueAll(portfolios, quotes, rates)
    expect(all.netWorth).toBe(8700 + 800)
    expect(all.byClass.crypto).toBe(800)
    expect(all.allocation.reduce((s, a) => s + a.weight, 0)).toBeCloseTo(1)
    expect(all.byPortfolio).toHaveLength(3)
  })

  it('is all zeros for empty portfolios (fresh install)', () => {
    const all = valueAll([portfolios[2]], {}, rates)
    expect(all.netWorth).toBe(0)
    expect(all.allocation.every((a) => a.weight === 0)).toBe(true)
  })
})

describe('quoteKey', () => {
  it('keys crypto by currency too, equities by provider id', () => {
    expect(quoteKey({ source: 'coingecko', providerId: 'bitcoin', currency: 'DKK' })).toBe('coingecko:bitcoin:DKK')
    expect(quoteKey({ source: 'yahoo', providerId: 'NVDA', currency: 'USD' })).toBe('yahoo:NVDA')
  })
})

describe('position display fields', () => {
  it('exposes provider, symbol and day change % for the portfolio card', () => {
    const v = valueHolding(nvda, { price: 110, prevClose: 100, currency: 'USD', live: true, provider: 'finnhub' }, rates)
    expect(v).toMatchObject({ symbol: 'NVDA', provider: 'finnhub' })
    expect(v.dayChangePct).toBeCloseTo(0.1)
    expect(valueHolding(nvda, undefined, rates)).toMatchObject({ provider: null, dayChangePct: null })
    expect(valueHolding({ ...nvda, source: 'manual', manualPrice: 5 }, undefined, rates).provider).toBe('manual')
  })
})

describe('cost basis / P&L (CSV import)', () => {
  const h = { ...nvda, avgCost: 100 }
  it('computes P&L per position and per portfolio, only where a cost exists', () => {
    const v = valueHolding(h, live(120, 120), rates)
    expect(v).toMatchObject({ costBase: 6000, pnlBase: 1200 })
    expect(v.pnlPct).toBeCloseTo(0.2)
    expect(valueHolding(nvda, live(120, 120), rates)).toMatchObject({ costBase: null, pnlBase: null, pnlPct: null })

    const p = valuePortfolio({ id: 'x', name: 'X', balances: bal(), holdings: [h, { ...nvda, id: 'b' }] }, { [quoteKey(nvda)]: live(120, 120) }, rates)
    expect(p).toMatchObject({ costCount: 1, costBasis: 6000, pnl: 1200 })
    expect(p.pnlPct).toBeCloseTo(0.2)
  })
  it('does not report P&L for an unpriced position, and exposes the snapshot date', () => {
    expect(valueHolding(h, undefined, rates).pnlBase).toBeNull()
    const snap = valueHolding({ ...nvda, source: 'manual', manualPrice: 50, importedAt: 42 }, undefined, rates)
    expect(snap.snapshotAt).toBe(42)
  })
})

describe('day change only counts live-priced positions', () => {
  const snap = { id: 's', providerId: 'Fund', assetClass: 'etf', currency: 'DKK', quantity: 5, source: 'manual', manualPrice: 100, importedAt: 1 }
  it('a snapshot-only portfolio has no day change (null, not 0.00%), and does not dilute a live one', () => {
    const onlySnap = valuePortfolio({ id: 'a', name: 'A', balances: bal(), holdings: [snap] }, {}, rates)
    expect(onlySnap).toMatchObject({ liveCount: 0, dayChange: 0, dayChangePct: null })

    const mixed = valuePortfolio({ id: 'b', name: 'B', balances: bal(), holdings: [nvda, snap] }, { [quoteKey(nvda)]: live(120, 110) }, rates)
    expect(mixed).toMatchObject({ liveCount: 1, liveValue: 7200 })
    expect(mixed.dayChangePct).toBeCloseTo(600 / 6600) // vs the live position only, ignoring the 500 DKK snapshot
    const all = valueAll([onlySnap, mixed].map((p, i) => ({ id: p.id, name: p.name, balances: bal(), holdings: i ? [nvda, snap] : [snap] })), { [quoteKey(nvda)]: live(120, 110) }, rates)
    expect(all.liveCount).toBe(1)
    expect(all.dayChangePct).toBeCloseTo(600 / 6600)
  })
})
