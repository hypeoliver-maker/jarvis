// Axis maths for the net-worth chart, kept out of the component so it is testable: round Y ticks with padding around
// the data, and X ticks that land on round clock times / days / months in the viewer's local time.

const NICE = [1, 2, 2.5, 5, 10]
const niceStep = (raw) => {
  const exp = Math.floor(Math.log10(raw))
  const f = raw / 10 ** exp
  return (NICE.find((n) => f <= n + 1e-9) ?? 10) * 10 ** exp
}
const clean = (n, step) => Number(n.toFixed(Math.max(0, 2 - Math.floor(Math.log10(step)))))

/**
 * @param {number} min lowest value in the data   @param {number} max highest
 * @param {number} count target number of intervals
 * @returns {{ domain: [number, number], ticks: number[] } | null}
 * Flat data (min === max) still gets a readable range (+-1 %). A non-negative series never gets a negative axis.
 */
export function niceScale(min, max, count = 4, padRatio = 0.14) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null
  const span = max - min
  const pad = span > 0 ? span * padRatio : Math.max(Math.abs(max) * 0.01, 1)
  let lo = min - pad
  const hi = max + pad
  if (min >= 0) lo = Math.max(0, lo)
  const step = niceStep((hi - lo) / count)
  const start = Math.floor(lo / step + 1e-9) * step
  const end = Math.ceil(hi / step - 1e-9) * step
  const ticks = []
  for (let v = start; v <= end + step / 2; v += step) ticks.push(clean(v, step))
  return { domain: [ticks[0], ticks[ticks.length - 1]], ticks }
}

const MIN = 60_000
const H = 60 * MIN
const D = 24 * H
const STEPS = [15 * MIN, 30 * MIN, H, 2 * H, 3 * H, 6 * H, 12 * H, D, 2 * D, 7 * D, 14 * D]
const MONTH_STEPS = [1, 2, 3, 6, 12]

/**
 * X ticks between t0 and t1 (epoch ms), about `target` of them, aligned to local time: whole hours below a day,
 * local midnights up to a few weeks, then the 1st of a month.
 */
export function timeTicks(t0, t1, target = 5) {
  if (!(t1 > t0)) return [t0]
  const span = t1 - t0
  const step = STEPS.find((s) => span / s <= target)
  const ticks = []
  if (step) {
    const off = new Date(t0).getTimezoneOffset() * MIN // local = utc - offset
    for (let t = Math.ceil((t0 - off) / step) * step + off; t <= t1; t += step) ticks.push(t)
    return ticks
  }
  const months = span / (30.44 * D)
  const every = MONTH_STEPS.find((m) => months / m <= target) ?? 12
  const d = new Date(t0)
  let y = d.getFullYear()
  let m = d.getMonth() + (d.getDate() > 1 || d.getTime() > new Date(y, d.getMonth(), 1).getTime() ? 1 : 0)
  m = Math.ceil(m / every) * every
  for (;; m += every) {
    const t = new Date(y, m, 1).getTime()
    if (t > t1) break
    ticks.push(t)
  }
  return ticks
}
