import { describe, expect, it } from 'vitest'
import { buildBackcast, buildGrid, mergeHistory, mergeResolutions, normalizeWeights, parseChartSeries, priceAt, syntheticBackcast } from './backcast.js'

const D = 86_400_000
const s = (pairs) => pairs.map(([t, p]) => ({ t, p }))

describe('series helpers', () => {
  it('parses Yahoo chart JSON and drops null closes', () => {
    const json = { chart: { result: [{ timestamp: [3, 1, 2, 4], indicators: { quote: [{ close: [30, 10, null, 40] }] } }] } }
    expect(parseChartSeries(json)).toEqual([{ t: 1000, p: 10 }, { t: 3000, p: 30 }, { t: 4000, p: 40 }])
    expect(parseChartSeries({})).toEqual([])
  })

  it('lets the finer series win where resolutions overlap', () => {
    const daily = s([[0, 1], [10, 2], [20, 3], [30, 4]])
    const fine = s([[20, 30], [25, 35], [30, 40]])
    expect(mergeResolutions([daily, fine]).map((x) => [x.t, x.p])).toEqual([[0, 1], [10, 2], [20, 30], [25, 35], [30, 40]])
  })

  it('looks up the last price at or before a time', () => {
    const ser = s([[10, 1], [20, 2], [30, 3]])
    expect(priceAt(ser, 5)).toBeNull()
    expect(priceAt(ser, 10)).toBe(1)
    expect(priceAt(ser, 25)).toBe(2)
    expect(priceAt(ser, 99)).toBe(3)
  })

  it('normalises weights', () => {
    expect(normalizeWeights({ stock: 3, etf: 1, crypto: 0, cash: 0 })).toEqual({ stock: 0.75, etf: 0.25, crypto: 0, cash: 0 })
    expect(normalizeWeights({ stock: 0 })).toBeNull()
  })
})

describe('buildBackcast', () => {
  const weights = { stock: 0.5, etf: 0.3, crypto: 0.1, cash: 0.1 }
  const series = {
    stock: s([[0, 100], [1, 110], [2, 120]]), // +20%
    etf: s([[0, 50], [1, 50], [2, 55]]), // +10%
    crypto: s([[0, 10], [1, 20], [2, 40]]), // x4
  }

  it('is a weighted blend of the drivers and ends at exactly 1', () => {
    const { points } = buildBackcast({ weights, series })
    expect(points[points.length - 1]).toEqual([2, 1])
    // t=0: 0.5*(100/120) + 0.3*(50/55) + 0.1*(10/40) + 0.1 = 0.41667 + 0.27273 + 0.025 + 0.1 = 0.8144
    expect(points[0][1]).toBeCloseTo(0.5 * (100 / 120) + 0.3 * (50 / 55) + 0.1 * 0.25 + 0.1, 5)
  })

  it('keeps cash flat: an all-cash portfolio never moves', () => {
    const r = buildBackcast({ weights: { stock: 0, etf: 0, crypto: 0, cash: 1 }, series })
    expect(r.points.every(([, v]) => v === 1)).toBe(true)
  })

  it('falls back to an available driver for a missing one and reports it', () => {
    const r = buildBackcast({ weights, series: { stock: series.stock } })
    expect(r.missing).toEqual(['etf', 'crypto'])
    expect(r.drivers).toEqual(['Nasdaq-100'])
    expect(buildBackcast({ weights, series: {} })).toBeNull()
  })
})

describe('syntheticBackcast', () => {
  const weights = { stock: 0.6, etf: 0.2, crypto: 0.1, cash: 0.1 }
  it('is deterministic per seed, ends at 1, covers a year and is labelled by an empty driver list', () => {
    const now = Date.UTC(2026, 8, 19, 16)
    const a = syntheticBackcast({ weights, now, seed: 42 })
    const b = syntheticBackcast({ weights, now, seed: 42 })
    const c = syntheticBackcast({ weights, now, seed: 43 })
    expect(a.points).toEqual(b.points)
    expect(a.points).not.toEqual(c.points)
    expect(a.points[a.points.length - 1][1]).toBe(1)
    expect(a.points[0][0]).toBeLessThan(now - 360 * D)
    expect(a.drivers).toEqual([])
    expect(a.points.every(([, r]) => r > 0.2 && r < 5)).toBe(true) // realistic range, no blow-ups
  })
  it('builds a multi-resolution grid (daily / hourly / 5-minute)', () => {
    const now = Date.UTC(2026, 8, 19, 16)
    const g = buildGrid(now)
    expect(g[g.length - 1]).toBe(now)
    expect(g.length).toBeGreaterThan(1000)
    expect(g).toEqual([...g].sort((x, y) => x - y))
  })
})

describe('mergeHistory', () => {
  const back = { points: [[100, 0.8], [200, 0.9], [300, 1.0]] }

  it('scales the estimate to meet the first recorded value with no jump', () => {
    const real = [{ t: 300, v: 851_000 }, { t: 400, v: 852_000 }]
    const rows = mergeHistory(real, back, 0)
    expect(rows.filter((r) => r.est).map((r) => r.v)).toEqual([(0.8 / 1.0) * 851_000, (0.9 / 1.0) * 851_000]) // points before the seam only
    expect(rows.filter((r) => !r.est)).toEqual(real)
  })

  it('re-anchors when the market moved between generation and the first recorded point', () => {
    // generated at r=1 (t=300); recorded starts later at t=500. The estimate still ends at the recorded value.
    const rows = mergeHistory([{ t: 500, v: 900_000 }], back, 0)
    expect(rows.filter((r) => r.est).pop().v).toBeCloseTo(900_000)
  })

  it('anchors on the current net worth when nothing is recorded yet, and passes through when disabled', () => {
    expect(mergeHistory([], back, 500_000).pop()).toMatchObject({ est: true, v: 500_000 })
    expect(mergeHistory([{ t: 1, v: 5 }], null, 0)).toEqual([{ t: 1, v: 5 }])
    expect(mergeHistory([{ t: 1, v: 5 }], { points: [] }, 0)).toEqual([{ t: 1, v: 5 }])
  })
})

describe('weightsDrift', () => {
  it('measures the largest per-class move, and treats a missing side as fully drifted', async () => {
    const { weightsDrift, REBUILD_DRIFT } = await import('./backcast.js')
    expect(weightsDrift({ stock: 1, etf: 0, crypto: 0, cash: 0 }, { stock: 0.46, etf: 0.53, crypto: 0.01, cash: 0 })).toBeCloseTo(0.54)
    expect(weightsDrift({ stock: 0.5, etf: 0.5 }, { stock: 0.48, etf: 0.52 })).toBeLessThan(REBUILD_DRIFT)
    expect(weightsDrift(null, { stock: 1 })).toBe(1)
  })
})
