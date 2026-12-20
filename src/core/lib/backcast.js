// Estimated net-worth history ("backcast").
//
// Balances are typed in by hand, so no API knows what the portfolio was worth last month. This module
// ESTIMATES it: today's allocation is assumed to have been held throughout, and each asset class moves
// with a real market series (stocks ~ Nasdaq-100, ETFs ~ MSCI World, crypto ~ Bitcoin, cash flat):
//
//     r(t) = Σ_class  weight_class × P_class(t) / P_class(now)          (r(now) = 1)
//
// The result is stored RELATIVE (r, not DKK) and scaled to the real recorded value at render time, so it
// always joins the recorded history seamlessly. It ignores deposits, trades and currency moves and is always
// labelled ESTIMATED in the UI. If no market data is reachable, a seeded random walk stands in and is
// labelled SIMULATED.

export const DRIVERS = {
  stock: { symbol: '^NDX', label: 'Nasdaq-100' },
  etf: { symbol: 'URTH', label: 'MSCI World' },
  crypto: { symbol: 'BTC-USD', label: 'Bitcoin' },
}

const H = 3_600_000
const D = 24 * H

/** Yahoo chart JSON -> [{ t (ms), p }] sorted, null closes dropped. */
export function parseChartSeries(json) {
  const r = json?.chart?.result?.[0]
  const ts = r?.timestamp
  const close = r?.indicators?.quote?.[0]?.close
  if (!Array.isArray(ts) || !Array.isArray(close)) return []
  const out = []
  for (let i = 0; i < ts.length; i++) if (Number.isFinite(close[i]) && close[i] > 0) out.push({ t: ts[i] * 1000, p: close[i] })
  return out.sort((a, b) => a.t - b.t)
}

/**
 * Combine series of different resolution: the finer series wins in the period it covers.
 * @param {Array<{t,p}[]>} seriesCoarseToFine
 */
export function mergeResolutions(seriesCoarseToFine) {
  let merged = []
  for (const s of seriesCoarseToFine) {
    if (!s?.length) continue
    const start = s[0].t
    merged = [...merged.filter((x) => x.t < start), ...s]
  }
  return merged
}

/** Last price at or before t (step-hold), or null before the series starts. Binary search. */
export function priceAt(series, t) {
  if (!series.length || t < series[0].t) return null
  let lo = 0
  let hi = series.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (series[mid].t <= t) lo = mid
    else hi = mid - 1
  }
  return series[lo].p
}

export function normalizeWeights(byClass) {
  const total = Object.values(byClass).reduce((s, v) => s + Math.max(0, v), 0)
  if (!(total > 0)) return null
  return Object.fromEntries(Object.entries(byClass).map(([k, v]) => [k, Math.max(0, v) / total]))
}

/**
 * @param weights {stock, etf, crypto, cash} fractions summing to 1
 * @param series  { stock?, etf?, crypto? } merged driver series; a class without a series follows the first one that exists
 * @returns {{ points: [number, number][], drivers: string[], missing: string[] } | null}
 */
export function buildBackcast({ weights, series }) {
  const active = ['stock', 'etf', 'crypto'].filter((c) => weights[c] > 0)
  const available = ['stock', 'etf', 'crypto'].map((c) => series[c]).find((s) => s?.length)
  if (!available) return null

  const missing = active.filter((c) => !series[c]?.length)
  const seriesOf = (c) => (series[c]?.length ? series[c] : available)
  // The time grid: the equity-like driver's own timestamps (whatever has the finest coverage of the window).
  const gridSource = series.stock?.length ? series.stock : series.etf?.length ? series.etf : available
  const now = Object.fromEntries(active.map((c) => [c, seriesOf(c)[seriesOf(c).length - 1].p]))

  const points = []
  for (const { t } of gridSource) {
    let r = weights.cash ?? 0
    let ok = true
    for (const c of active) {
      const p = priceAt(seriesOf(c), t)
      if (p == null) {
        ok = false
        break
      }
      r += weights[c] * (p / now[c])
    }
    if (ok) points.push([t, r])
  }
  if (points.length < 2) return null
  // Anchor exactly: the last point is "now" (r = 1).
  const last = points[points.length - 1][1]
  return { points: points.map(([t, r]) => [t, r / last]), drivers: active.filter((c) => !missing.includes(c)).map((c) => DRIVERS[c].label), missing }
}

// ---- fallback: clearly-labelled simulation when no market data is reachable ----------------------
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (rand) => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())

/** Timestamps: daily for a year, hourly for 30 days, 5-minute for 5 days (finer wins where they overlap). */
export function buildGrid(now) {
  const fine = []
  for (let t = now - 5 * D; t <= now; t += 5 * 60_000) fine.push(t)
  const hourly = []
  for (let t = now - 30 * D; t < now - 5 * D; t += H) hourly.push(t)
  const daily = []
  for (let t = now - 365 * D; t < now - 30 * D; t += D) daily.push(t)
  return [...daily, ...hourly, ...fine]
}

/** Deterministic (seeded) random walk; equity-like vol scaled by the crypto share. Ends at r = 1. */
export function syntheticBackcast({ weights, now, seed = 1 }) {
  const rand = mulberry32(seed)
  const grid = buildGrid(now)
  const risky = (weights.stock ?? 0) + (weights.etf ?? 0) + (weights.crypto ?? 0)
  const annualVol = 0.18 * ((weights.stock ?? 0) + (weights.etf ?? 0)) + 0.6 * (weights.crypto ?? 0)
  const annualDrift = 0.08 * risky
  const yearMs = 365 * D
  let level = 1
  const raw = []
  for (let i = 0; i < grid.length; i++) {
    if (i > 0) {
      const dt = (grid[i] - grid[i - 1]) / yearMs
      level *= Math.exp((annualDrift - 0.5 * annualVol ** 2) * dt + annualVol * Math.sqrt(dt) * gauss(rand))
    }
    raw.push([grid[i], level])
  }
  const last = raw[raw.length - 1][1]
  return { points: raw.map(([t, r]) => [t, r / last]), drivers: [], missing: [] }
}

/**
 * Real recorded points + the estimated past before them, as { t, v, est? } sorted rows in DKK.
 * The estimate is scaled so it meets the first recorded value exactly (no jump at the seam).
 * @param real     [{ t, v }] recorded history
 * @param backcast { points: [t, r][] } or null
 * @param netWorthNow used as the anchor when nothing has been recorded yet
 */
export function mergeHistory(real, backcast, netWorthNow) {
  const rows = real.map((p) => ({ t: p.t, v: p.v }))
  if (!backcast?.points?.length) return rows
  const seamT = real.length ? real[0].t : Infinity
  const seamValue = real.length ? real[0].v : netWorthNow
  if (!(seamValue > 0)) return rows

  // Relative level AT the seam (step-hold: the last estimate at or before the first recorded time), so the
  // estimate meets the recorded series exactly. Only points strictly before the seam are emitted.
  const upToSeam = backcast.points.filter(([t]) => t <= seamT)
  if (!upToSeam.length) return rows
  const rSeam = upToSeam[upToSeam.length - 1][1]
  const est = upToSeam.filter(([t]) => t < seamT).map(([t, r]) => ({ t, v: (r / rSeam) * seamValue, est: true }))
  return [...est, ...rows]
}

/** Largest absolute difference (in fraction points) between two weight sets: 0.1 = a class moved by 10 percentage points. */
export function weightsDrift(a, b) {
  if (!a || !b) return 1
  return Math.max(...['stock', 'etf', 'crypto', 'cash'].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0))))
}

/** An estimate built for a very different allocation than today's is misleading - rebuild past this drift. */
export const REBUILD_DRIFT = 0.1
