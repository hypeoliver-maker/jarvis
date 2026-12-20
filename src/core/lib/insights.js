import { effectiveHistory } from './history.js'

// Facts about a portfolio that a small language model gets wrong when it has to work them out itself: concentration, currency exposure,
// what moved today, how net worth changed over time, which numbers are not to be trusted. They are computed here, from the asset rows
// (core/lib/assets.js), and handed to the model as verified data. Pure.

const DAY = 86_400_000

export const positionsOf = (rows) => rows.filter((r) => r.kind === 'position')

/** What is not to be trusted in the totals. A position without a price counts as 0, so net worth is understated by whatever it is worth. */
export function dataQuality(rows) {
  const positions = positionsOf(rows)
  return {
    positions: positions.length,
    live: positions.filter((r) => r.live).length,
    unpriced: positions.filter((r) => !r.priced),
    snapshot: positions.filter((r) => r.priced && !r.live), // a price typed in or taken from an imported file: no day change, may be old
    stale: positions.filter((r) => r.stale),
    unresolved: positions.filter((r) => r.unresolved),
  }
}

/** The largest single positions (typed balances are lump sums, not positions) and how much of net worth the top few make up. */
export function concentration(rows, netWorth) {
  const positions = positionsOf(rows).filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
  const share = (n) => (netWorth > 0 ? positions.slice(0, n).reduce((s, r) => s + r.value, 0) / netWorth : null)
  const smallest = positions.at(-1) ?? null
  return { count: positions.length, top: positions[0] ?? null, smallest, smallestShare: smallest && netWorth > 0 ? smallest.value / netWorth : null, top3: share(3), top5: share(5), topShare: share(1) }
}

/** Value by the currency it is denominated in. Typed balances and unpriced positions are in the base currency. */
export function currencyExposure(rows, baseCurrency, netWorth) {
  const by = new Map()
  for (const r of rows) {
    if (!(r.value > 0)) continue
    const c = r.kind === 'position' && r.priceCurrency ? r.priceCurrency : baseCurrency
    by.set(c, (by.get(c) ?? 0) + r.value)
  }
  return [...by.entries()].map(([currency, value]) => ({ currency, value, weight: netWorth > 0 ? value / netWorth : 0 })).sort((a, b) => b.value - a.value)
}

/** The positions that moved net worth the most today, in money (a small holding with a big % move is not the story). */
export function dayContributors(rows, n = 3) {
  const live = positionsOf(rows).filter((r) => r.live && r.dayChange)
  return {
    top: [...live].sort((a, b) => Math.abs(b.dayChange) - Math.abs(a.dayChange)).slice(0, n * 2), // biggest money movers either way, largest first
    up: live.filter((r) => r.dayChange > 0).sort((a, b) => b.dayChange - a.dayChange).slice(0, n),
    down: live.filter((r) => r.dayChange < 0).sort((a, b) => a.dayChange - b.dayChange).slice(0, n),
  }
}

/**
 * How net worth changed over 1 day / 1 week / 1 month / 3 months, from the readings JARVIS recorded. Balances are typed in by hand, so a
 * deposit or an edit looks like a gain: these figures are "what changed", not "what the market did". A window the history does not reach
 * (or reaches with a big gap) is left out rather than guessed.
 */
export function historyChanges(points, netWorth, now = Date.now()) {
  const pts = effectiveHistory(points ?? [])
  if (pts.length < 2 || !(netWorth > 0)) return { since: null, readings: pts.length, changes: [] }
  const changes = []
  for (const days of [1, 7, 30, 90]) {
    const at = now - days * DAY
    const base = [...pts].reverse().find((p) => p.t <= at)
    if (!base || base.t < at - days * DAY * 0.4 || base.v <= 0) continue
    changes.push({ days, from: base.v, on: base.t, change: netWorth - base.v, pct: netWorth / base.v - 1 })
  }
  return { since: pts[0].t, readings: pts.length, changes }
}

/** Profit and loss since purchase, over the positions that have both a price and a cost basis. Best/worst by percentage. */
export function pnlSummary(rows) {
  const withPnl = positionsOf(rows).filter((r) => r.pnl != null)
  const pnl = withPnl.reduce((s, r) => s + r.pnl, 0)
  const value = withPnl.reduce((s, r) => s + r.value, 0)
  const byPct = [...withPnl].sort((a, b) => b.pnlPct - a.pnlPct)
  const losers = withPnl.filter((r) => r.pnl < 0).sort((a, b) => a.pnl - b.pnl)
  return { count: withPnl.length, pnl, pct: value - pnl > 0 ? pnl / (value - pnl) : null, best: byPct.slice(0, 2), worst: byPct.slice(-2).reverse(), losers, loss: losers.reduce((s, r) => s + r.pnl, 0) }
}
