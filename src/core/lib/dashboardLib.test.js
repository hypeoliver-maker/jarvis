import { describe, expect, it } from 'vitest'
import { compactHistory, pointsInRange, sanitizeHistory, shouldRecord } from './history.js'
import { formatDuration, marketStatus } from './markets.js'
import { nasdaqDate, parseDividends, parseEarnings } from '../services/events.js'
import { mergeNews } from '../services/news.js'

const H = 3_600_000
const D = 24 * H

describe('history', () => {
  const now = Date.UTC(2026, 8, 18, 12)

  it('keeps everything from the last 2 days, thins older data to hourly then daily', () => {
    const recent = Array.from({ length: 10 }, (_, i) => ({ t: now - i * 5 * 60_000, v: 1, p: {} }))
    const hourly = Array.from({ length: 12 }, (_, i) => ({ t: now - 10 * D + i * 5 * 60_000, v: 2, p: {} })) // same hour
    const daily = Array.from({ length: 6 }, (_, i) => ({ t: now - 100 * D + i * H, v: 3, p: {} })) // same day
    const out = compactHistory([...recent, ...hourly, ...daily], now)
    expect(out.filter((p) => p.v === 1)).toHaveLength(10)
    expect(out.filter((p) => p.v === 2).length).toBeLessThanOrEqual(2)
    expect(out.filter((p) => p.v === 3).length).toBeLessThanOrEqual(2)
    expect(out.map((p) => p.t)).toEqual([...out.map((p) => p.t)].sort((a, b) => a - b))
  })

  it('filters by range', () => {
    const pts = [{ t: now - 40 * D, v: 1 }, { t: now - 3 * D, v: 2 }, { t: now - H, v: 3 }]
    expect(pointsInRange(pts, '1D', now)).toHaveLength(1)
    expect(pointsInRange(pts, '1W', now)).toHaveLength(2)
    expect(pointsInRange(pts, '1M', now)).toHaveLength(2)
    expect(pointsInRange(pts, '1Y', now)).toHaveLength(3)
    expect(pointsInRange(pts, 'ALL', now)).toHaveLength(3)
  })

  it('rejects malformed stored points', () => {
    expect(sanitizeHistory([{ t: 1, v: 5 }, { t: 'x', v: 1 }, null, { t: 2, v: -1 }, { t: 0, v: 9 }])).toEqual([{ t: 0, v: 9, p: {} }, { t: 1, v: 5, p: {} }])
    expect(sanitizeHistory('nope')).toEqual([])
  })

  it('records on first point, on input edits, or after 5 minutes', () => {
    const last = { t: 1_000_000 }
    expect(shouldRecord({ last: null, now: 0, inputsChanged: false })).toBe(true)
    expect(shouldRecord({ last, now: last.t + 60_000, inputsChanged: false })).toBe(false)
    expect(shouldRecord({ last, now: last.t + 60_000, inputsChanged: true })).toBe(true)
    expect(shouldRecord({ last, now: last.t + 5 * 60_000, inputsChanged: false })).toBe(true)
  })
})

describe('marketStatus', () => {
  const byId = (now) => Object.fromEntries(marketStatus(now).map((m) => [m.id, m]))

  it('reports open markets and minutes to close on a weekday', () => {
    const m = byId(new Date('2026-09-18T14:00:00Z')) // Friday: NY 10:00, CPH 16:00
    expect(m.nyse).toMatchObject({ open: true, minutesToChange: 360, localTime: '10:00' })
    expect(m.cph).toMatchObject({ open: true, minutesToChange: 60 })
    expect(m.tse.open).toBe(false) // Tokyo 23:00
  })

  it('counts down to Monday\'s open over the weekend', () => {
    const m = byId(new Date('2026-09-19T12:00:00Z')) // Saturday, CPH 14:00
    expect(m.cph).toMatchObject({ open: false, minutesToChange: 2 * 1440 + 9 * 60 - 14 * 60 })
  })

  it('formats durations', () => {
    expect(formatDuration(45)).toBe('45m')
    expect(formatDuration(125)).toBe('2h 05m')
    expect(formatDuration(2580)).toBe('1d 19h')
  })
})

describe('events parsing', () => {
  it('parses Nasdaq dates', () => {
    expect(nasdaqDate('9/2/2026')).toBe('2026-09-02')
    expect(nasdaqDate('N/A')).toBeNull()
  })

  it('keeps only wanted symbols and describes earnings', () => {
    const json = { data: { rows: [{ symbol: 'AAPL', name: 'Apple', time: 'time-after-hours', epsForecast: '$1.20' }, { symbol: 'ZZZ', name: 'Other' }] } }
    const ev = parseEarnings(json, '2026-10-30', new Set(['AAPL']))
    expect(ev).toEqual([{ id: 'earn:AAPL:2026-10-30', kind: 'earnings', date: '2026-10-30', symbol: 'AAPL', name: 'Apple', session: 'after close', detail: 'after close · EPS est. $1.20' }])
  })

  it('emits ex-dividend and payout events only inside the window', () => {
    const json = { data: { calendar: { rows: [{ symbol: 'KO', companyName: 'Coca-Cola', dividend_Ex_Date: '9/10/2026', payment_Date: '10/01/2026', dividend_Rate: 0.5 }] } } }
    const ev = parseDividends(json, new Set(['KO']), '2026-09-18', '2026-10-02')
    expect(ev.map((e) => [e.kind, e.date])).toEqual([['payout', '2026-10-01']]) // ex-date already passed
  })
})

describe('mergeNews', () => {
  it('dedupes across sources, sorts newest first, undated last', () => {
    const out = mergeNews([
      [{ title: 'Fed holds rates!', t: 100, source: 'A' }, { title: 'Old', t: 10, source: 'A' }],
      [{ title: 'fed holds rates', t: 200, source: 'B' }, { title: 'Undated', t: null, source: 'B' }],
    ])
    expect(out.map((n) => n.title)).toEqual(['fed holds rates', 'Old', 'Undated'])
  })
})

describe('rebalance', () => {
  it('parses targets, flags invalid sums, and computes the DKK to move', async () => {
    const { parseTargets, rebalancePlan } = await import('./rebalance.js')
    expect(parseTargets({ stock: '', etf: '', crypto: '', cash: '' })).toBeNull()
    expect(parseTargets({ stock: '60', etf: '30', crypto: '5', cash: '4' }).valid).toBe(false)
    const t = parseTargets({ stock: '50', etf: '30', crypto: '10', cash: '10' })
    expect(t.valid).toBe(true)
    const plan = rebalancePlan([{ assetClass: 'stock', weight: 0.6 }, { assetClass: 'etf', weight: 0.2 }, { assetClass: 'crypto', weight: 0.1 }, { assetClass: 'cash', weight: 0.1 }], 1000, t)
    expect(plan.find((p) => p.assetClass === 'stock').move).toBeCloseTo(-100)
    expect(plan.find((p) => p.assetClass === 'etf').move).toBeCloseTo(100)
    expect(plan.find((p) => p.assetClass === 'cash').move).toBeCloseTo(0)
  })
})

describe('terminal intents', () => {
  it('maps English and Danish phrasing, and rejects gibberish', async () => {
    const { detectIntent } = await import('../terminal/commands.js')
    expect(detectIntent('what is my net worth?')).toBe('networth')
    expect(detectIntent('hvad er min formue')).toBe('networth')
    expect(detectIntent('show market movers')).toBe('movers')
    expect(detectIntent('how are the markets')).toBe('markets')
    expect(detectIntent('nyheder')).toBe('news')
    expect(detectIntent('edit saxo')).toBe('edit')
    expect(detectIntent('rebalance please')).toBe('rebalance')
    expect(detectIntent('blorp')).toBeNull()
  })
})

describe('sanitizeHolding keeps CSV-import fields', () => {
  it('keeps avgCost and (manual only) importedAt, drops junk', async () => {
    const { sanitizeHolding } = await import('../store/sanitize.js')
    expect(sanitizeHolding({ providerId: 'nvda', quantity: 1, avgCost: 90 })).toMatchObject({ providerId: 'NVDA', avgCost: 90 })
    expect(sanitizeHolding({ providerId: 'nvda', quantity: 1, avgCost: -5 })).not.toHaveProperty('avgCost')
    expect(sanitizeHolding({ providerId: 'Fund', source: 'manual', quantity: 2, manualPrice: 10, importedAt: 99 })).toMatchObject({ importedAt: 99, manualPrice: 10 })
    expect(sanitizeHolding({ providerId: 'NVDA', quantity: 1, importedAt: 99 })).not.toHaveProperty('importedAt')
  })
})

describe('effectiveHistory', () => {
  it('starts the chart at the most recent portfolio reset, leaving normal moves alone', async () => {
    const { effectiveHistory } = await import('./history.js')
    const p = (v) => ({ t: 0, v })
    expect(effectiveHistory([p(41_000), p(45_000), p(851_000), p(852_000), p(850_500)]).map((x) => x.v)).toEqual([851_000, 852_000, 850_500])
    expect(effectiveHistory([p(100), p(99), p(101), p(98)]).map((x) => x.v)).toEqual([100, 99, 101, 98]) // ordinary movement
    expect(effectiveHistory([p(100), p(300), p(310), p(120)]).map((x) => x.v)).toEqual([120]) // last reset wins
    expect(effectiveHistory([])).toEqual([])
    expect(effectiveHistory([p(5)]).length).toBe(1)
  })
})
