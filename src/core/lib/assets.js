import { CLASS_META } from '../config/portfolios.js'
import { SLICE_PALETTE } from '../config/views.js'

// The flat "asset list": every position and every typed balance across all accounts as one row, in the base currency.
// The table view, the breakdown view and the terminal all read this instead of walking the valuation tree themselves.
// Pure - it only reshapes the output of valueAll().

/**
 * @param {ReturnType<import('./valuation.js').valueAll>} valuation
 * @returns {AssetRow[]} one row per position and per non-zero balance; their values add up to valuation.netWorth
 *
 * @typedef {{
 *   id: string, kind: 'position' | 'balance', name: string, symbol: string | null,
 *   accountId: string, account: string, accent: string | undefined, assetClass: string,
 *   quantity: number | null, price: number | null, priceCurrency: string | null,
 *   value: number, priced: boolean, live: boolean, provider: string | null, stale: boolean,
 *   dayChange: number, dayChangePct: number | null, pnl: number | null, pnlPct: number | null,
 * }} AssetRow
 */
export function buildAssetRows(valuation) {
  const rows = []
  for (const p of valuation?.byPortfolio ?? []) {
    const owner = { accountId: p.id, account: p.name, accent: p.accent }
    for (const pos of p.positions) {
      rows.push({
        id: `${p.id}:${pos.id}`,
        kind: 'position',
        name: pos.label,
        symbol: pos.symbol,
        ...owner,
        assetClass: pos.assetClass,
        quantity: pos.quantity,
        price: pos.priced ? pos.price : null,
        priceCurrency: pos.priced ? pos.priceCurrency : null,
        value: pos.valueBase,
        priced: pos.priced,
        live: pos.priced && pos.provider !== 'manual', // only a market price has a day change
        provider: pos.provider,
        unresolved: pos.unresolved,
        stale: pos.stale,
        asOf: pos.quoteAsOf ?? null,
        snapshotAt: pos.snapshotAt ?? null,
        dayChange: pos.dayChangeBase,
        dayChangePct: pos.dayChangePct,
        pnl: pos.pnlBase,
        pnlPct: pos.pnlPct,
      })
    }
    for (const [assetClass, amount] of Object.entries(p.balances ?? {})) {
      if (!amount) continue
      rows.push({
        id: `${p.id}:balance:${assetClass}`,
        kind: 'balance',
        name: `${CLASS_META[assetClass]?.label ?? assetClass} balance`,
        symbol: null,
        ...owner,
        assetClass,
        quantity: null,
        price: null,
        priceCurrency: null,
        value: amount,
        priced: true,
        live: false,
        provider: null,
        unresolved: null,
        stale: false,
        asOf: null,
        snapshotAt: null,
        dayChange: 0,
        dayChangePct: null,
        pnl: null,
        pnlPct: null,
      })
    }
  }
  return rows
}

/** The account filter names an account by id; if that account has been removed or renamed, fall back to "all". */
export const resolveAccount = (accountId, portfolios) => (accountId !== 'all' && portfolios.some((p) => p.id === accountId) ? accountId : 'all')

export function filterRows(rows, { account = 'all', assetClass = 'all' } = {}) {
  return rows.filter((r) => (account === 'all' || r.accountId === account) && (assetClass === 'all' || r.assetClass === assetClass))
}

const KEYS = {
  name: (r) => (r.symbol ?? r.name).toLowerCase(),
  account: (r) => r.account.toLowerCase(),
  class: (r) => r.assetClass,
  value: (r) => r.value,
  day: (r) => (r.live ? r.dayChangePct : null), // a typed or imported price has no day change, whatever its 0% placeholder says
  pnl: (r) => r.pnlPct,
}

/** Sorts a copy. Rows with no value for the sort key (no day change, no cost basis) always go last, whichever direction. */
export function sortRows(rows, { sort = 'value', dir = 'desc' } = {}) {
  const key = KEYS[sort] ?? KEYS.value
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => {
    const x = key(a)
    const y = key(b)
    if (x == null || y == null) return x == null && y == null ? b.value - a.value : x == null ? 1 : -1
    const c = typeof x === 'string' ? x.localeCompare(y) : x - y
    return c !== 0 ? c * sign : b.value - a.value || a.id.localeCompare(b.id)
  })
}

/** Totals over a set of rows (the table footer). Day change is over live-priced rows only, like everywhere else. */
export function summarizeRows(rows) {
  const value = rows.reduce((s, r) => s + r.value, 0)
  const live = rows.filter((r) => r.live)
  const liveValue = live.reduce((s, r) => s + r.value, 0)
  const dayChange = live.reduce((s, r) => s + r.dayChange, 0)
  return { count: rows.length, value, dayChange, dayChangePct: liveValue - dayChange > 0 ? dayChange / (liveValue - dayChange) : null }
}

const HOLDING_SLICES = 10 // "by holding" shows this many, the rest are folded into one "Other" slice

/**
 * Groups the asset list for the breakdown view.
 * @param {AssetRow[]} rows
 * @param {'class' | 'account' | 'holding'} by
 * @returns {{ id: string, label: string, color: string, value: number, weight: number, count: number, dayChange: number, dayChangePct: number | null }[]}
 *          largest first; weights are shares of the total of `rows` (zero and negative groups are left out)
 */
export function breakdownGroups(rows, by) {
  const keyOf = {
    class: (r) => ({ id: r.assetClass, label: CLASS_META[r.assetClass]?.label ?? r.assetClass, color: CLASS_META[r.assetClass]?.color }),
    account: (r) => ({ id: r.accountId, label: r.account, color: r.accent }),
    holding: (r) => ({ id: r.id, label: r.symbol ?? `${r.name} · ${r.account}`, color: undefined }), // two accounts can each hold "Cash balance"
  }[by] ?? ((r) => ({ id: r.assetClass, label: r.assetClass }))

  const map = new Map()
  for (const r of rows) {
    const k = keyOf(r)
    const g = map.get(k.id) ?? { ...k, rows: [] }
    g.rows.push(r)
    map.set(k.id, g)
  }
  let groups = [...map.values()].map((g) => ({ id: g.id, label: g.label, color: g.color, count: g.rows.length, ...summarizeRows(g.rows) })).filter((g) => g.value > 0)
  groups.sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))

  if (by === 'holding' && groups.length > HOLDING_SLICES + 1) {
    const rest = groups.slice(HOLDING_SLICES)
    const restRows = rows.filter((r) => rest.some((g) => g.id === r.id))
    groups = [...groups.slice(0, HOLDING_SLICES), { id: 'other', label: `Other (${rest.length})`, color: undefined, count: rest.length, ...summarizeRows(restRows) }]
  }

  const total = groups.reduce((s, g) => s + g.value, 0)
  return groups.map((g, i) => ({ ...g, color: g.color ?? SLICE_PALETTE[i % SLICE_PALETTE.length], weight: total > 0 ? g.value / total : 0 }))
}
