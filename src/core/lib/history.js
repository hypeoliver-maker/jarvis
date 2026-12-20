// Net-worth history: a local time series JARVIS records itself (balances are typed in by hand,
// so no API can supply history). Points: { t: epoch ms, v: net worth DKK, p: { [portfolioId]: total } }.

const H = 3_600_000
const D = 24 * H

export const RANGES = { '1D': D, '1W': 7 * D, '1M': 30 * D, '1Y': 365 * D, ALL: Infinity }
const RECORD_EVERY_MS = 5 * 60_000

/** Full resolution for 2 days, hourly up to 60 days, then daily - keeps a year at ~2k points. */
export function compactHistory(points, now = Date.now()) {
  const out = []
  let lastBucket = null
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const age = now - p.t
    if (age <= 2 * D) {
      out.push(p)
      lastBucket = null
      continue
    }
    const size = age <= 60 * D ? H : D
    const bucket = `${size}:${Math.floor(p.t / size)}`
    if (bucket === lastBucket) out[out.length - 1] = p // keep the latest reading in each bucket
    else {
      out.push(p)
      lastBucket = bucket
    }
  }
  return out
}

export function pointsInRange(points, range, now = Date.now()) {
  const span = RANGES[range] ?? Infinity
  return span === Infinity ? points : points.filter((p) => p.t >= now - span)
}

/** Validates anything read from storage / an import file. */
export function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((p) => p && Number.isFinite(p.t) && Number.isFinite(p.v) && p.v >= 0)
    .map((p) => ({ t: p.t, v: p.v, p: p.p && typeof p.p === 'object' ? p.p : {} }))
    .sort((a, b) => a.t - b.t)
    .slice(-20_000)
}

/** Ms until the next scheduled reading is stored (0 if one is due). */
export const nextRecordIn = (last, now = Date.now()) => (last ? Math.max(0, last.t + RECORD_EVERY_MS - now) : 0)

/** Should a new reading be stored? Always on input edits, otherwise every RECORD_EVERY_MS. */
export function shouldRecord({ last, now, inputsChanged }) {
  if (!last) return true
  return inputsChanged || now - last.t >= RECORD_EVERY_MS
}

/** A jump this big between two consecutive recorded points is an edit (import / typed balance), not a market move. */
const RESET_JUMP = 0.35

/**
 * The comparable part of the recorded history: everything from the most recent portfolio "reset" onward.
 * Points before it describe a different (typically smaller, half-imported) portfolio; showing them would draw
 * the import itself as +1000 % "growth". Nothing is deleted - this only selects what the chart uses.
 */
export function effectiveHistory(points) {
  for (let i = points.length - 1; i > 0; i--) {
    const prev = points[i - 1].v
    if (prev > 0 && Math.abs(points[i].v / prev - 1) > RESET_JUMP) return points.slice(i)
  }
  return points
}
