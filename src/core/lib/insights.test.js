import { describe, expect, it } from 'vitest'
import { historyPoints, NOW, valuation } from '../../testing/aiFixture.js'
import { buildAssetRows } from './assets.js'
import { concentration, currencyExposure, dataQuality, dayContributors, historyChanges, pnlSummary } from './insights.js'

const rows = buildAssetRows(valuation)
const nw = valuation.netWorth
const DAY = 86_400_000

describe('dataQuality', () => {
  it('finds the position with no price, the file-priced one, and counts the live ones', () => {
    const q = dataQuality(rows)
    expect(q.unpriced.map((r) => r.symbol)).toEqual(['NSG-XX'])
    expect(q.snapshot.map((r) => r.name)).toEqual(['Brightwater Indeks - Alle Markeder A5'])
    expect(q.positions).toBe(12)
    expect(q.live).toBe(10)
  })
})

describe('concentration', () => {
  it('uses positions only: a typed balance is not a "position"', () => {
    const c = concentration(rows, nw)
    expect(c.top.symbol).toBe('SXR8.DE') // the pension ETF balance (larger) is a balance
    expect(c.topShare).toBeCloseTo(c.top.value / nw, 10)
    expect(c.top3).toBeGreaterThan(c.topShare)
    expect(c.top5).toBeGreaterThan(c.top3)
    expect(c.count).toBe(11) // the unpriced one has no value
  })

  it('copes with an empty portfolio', () => {
    expect(concentration([], 0)).toMatchObject({ count: 0, top: null, top3: null })
  })
})

describe('currencyExposure', () => {
  it('splits value by the currency it trades in, balances in the base currency, and adds up to net worth', () => {
    const fx = currencyExposure(rows, valuation.baseCurrency, nw)
    expect(fx.map((f) => f.currency).sort()).toEqual([valuation.baseCurrency, 'EUR', 'USD'].sort())
    expect(fx.reduce((s, f) => s + f.value, 0)).toBeCloseTo(nw, 4)
    expect(fx.reduce((s, f) => s + f.weight, 0)).toBeCloseTo(1, 10)
  })
})

describe('dayContributors', () => {
  it('ranks by money, not by percentage: a small position with a big % move is not the story', () => {
    const d = dayContributors(rows, 3)
    expect(d.top[0].symbol).toBe('NVDA')
    expect(d.top[1].name).toBe('Bitcoin')
    const abs = d.top.map((r) => Math.abs(r.dayChange))
    expect([...abs].sort((a, b) => b - a)).toEqual(abs)
    expect(d.up.every((r) => r.dayChange > 0)).toBe(true)
    expect(d.down.every((r) => r.dayChange < 0)).toBe(true)
  })

  it('ignores positions without a live price', () => {
    expect(dayContributors(rows).top.some((r) => r.symbol === 'NSG-XX' || r.name.startsWith('Brightwater'))).toBe(false)
  })
})

describe('historyChanges', () => {
  it('reports the change since each window it can reach, against today\'s net worth', () => {
    const h = historyChanges(historyPoints, nw, NOW)
    expect(h.changes.map((c) => c.days)).toEqual([1, 7, 30]) // 40 days of history: no 90-day figure
    const month = h.changes.find((c) => c.days === 30)
    expect(month.change).toBeCloseTo(nw - month.from, 6)
    expect(month.pct).toBeCloseTo(nw / month.from - 1, 10)
  })

  it('leaves out a window the history does not reach, and never guesses over a big gap', () => {
    expect(historyChanges([{ t: NOW - 2 * DAY, v: 100, p: {} }], 110, NOW).changes).toEqual([])
    const gappy = [{ t: NOW - 60 * DAY, v: 100, p: {} }, { t: NOW - 3 * DAY, v: 105, p: {} }, { t: NOW - 1000, v: 108, p: {} }]
    expect(historyChanges(gappy, 110, NOW).changes).toEqual([]) // the nearest reading before each window start is too far from it
    const dense = [{ t: NOW - 8 * DAY, v: 100, p: {} }, { t: NOW - 7 * DAY - 3_600_000, v: 101, p: {} }, { t: NOW - DAY - 3_600_000, v: 105, p: {} }, { t: NOW - 1000, v: 108, p: {} }]
    expect(historyChanges(dense, 110, NOW).changes.map((c) => [c.days, c.from])).toEqual([[1, 105], [7, 101]])
  })

  it('starts after a portfolio "reset" (an import) instead of showing it as growth', () => {
    const pts = [{ t: NOW - 20 * DAY, v: 100, p: {} }, { t: NOW - 10 * DAY, v: 1000, p: {} }, { t: NOW - 8 * DAY, v: 1010, p: {} }, { t: NOW - 1000, v: 1020, p: {} }]
    const h = historyChanges(pts, 1020, NOW)
    expect(h.since).toBe(NOW - 10 * DAY)
    expect(h.changes.every((c) => c.from >= 1000)).toBe(true)
  })
})

describe('pnlSummary', () => {
  it('sums profit over positions with a cost basis and a price only', () => {
    const p = pnlSummary(rows)
    expect(p.count).toBe(10) // Ethereum has no cost basis, the unpriced one has no price
    expect(p.pnl).toBeCloseTo(rows.filter((r) => r.pnl != null).reduce((s, r) => s + r.pnl, 0), 6)
    expect(p.worst[0].symbol).toBe('MAERSK-A.CO')
    expect(p.losers.map((r) => r.symbol)).toEqual(['MAERSK-A.CO'])
    expect(p.loss).toBeCloseTo(p.losers[0].pnl, 6)
    expect(p.best[0].pnlPct).toBeGreaterThanOrEqual(p.best[1].pnlPct)
  })
})
