import { concentration, historyChanges, positionsOf } from './insights.js'
import { CLASS_META } from '../config/portfolios.js'
import { rebalancePlan } from './rebalance.js'

// What each number rests on, and what looks unusual. Two things a small language model must never improvise:
//  - PRICE STATUS: is a value live, stale, imported (from a file or typed), or missing? An imported value is never "live".
//  - FLAGS: rule-based, with the rule and its threshold stated, never a vague "this looks odd".
// Also the honest limits of the exposure data: what the stored positions can and cannot say about sector, region, asset type and index.
// Pure: everything is derived from the asset rows (core/lib/assets.js).

/** live = a market price fetched now; stale = the last good market price (the refresh failed); imported = from a file or typed; none = no price. */
export function priceStatus(row) {
  if (row.kind !== 'position') return 'balance'
  if (!row.priced) return 'none'
  if (row.provider === 'manual') return 'imported'
  return row.stale ? 'stale' : 'live'
}

const sum = (rows) => rows.reduce((s, r) => s + r.value, 0)

/**
 * Splits the portfolio by what its value rests on.
 * @returns {{ live, stale, imported, unresolved, noQuote, balances }} each `{ rows, value, weight }`; `imported` also keeps the rows that carry an
 *   "unresolved" reason (a file price kept because no ticker could be proven). `unresolved` = unpriced AND no proven ticker; `noQuote` = unpriced
 *   although a ticker exists (the feed did not return it, or has not loaded yet).
 */
export function priceProvenance(rows, netWorth) {
  const by = (pred) => {
    const list = rows.filter(pred)
    return { rows: list, value: sum(list), weight: netWorth > 0 ? sum(list) / netWorth : 0 }
  }
  return {
    live: by((r) => priceStatus(r) === 'live'),
    stale: by((r) => priceStatus(r) === 'stale'),
    imported: by((r) => priceStatus(r) === 'imported'),
    unresolved: by((r) => priceStatus(r) === 'none' && !!r.unresolved),
    noQuote: by((r) => priceStatus(r) === 'none' && !r.unresolved),
    balances: by((r) => r.kind === 'balance'),
  }
}

/** Is every position priced by a live market quote? (Typed balances are lump sums, not prices, and do not count against it.) */
export const allPricesLive = (rows) => positionsOf(rows).every((r) => priceStatus(r) === 'live')

// A crypto ticker on a stock-market feed looks like "BTC-USD"; a listed security looks like "MSFT" or "SXR8.DE".
const CRYPTO_PAIR = /-(USD|EUR|GBP|DKK|USDT|BTC|ETH)$/i

/**
 * Positions whose stored asset class contradicts how they are priced: classed "crypto" but valued by a stock-market feed under an ordinary
 * ticker (an old importer used the ACCOUNT type as the class). This is a suspicion from evidence in the data, not a re-classification.
 */
export function classSuspects(rows) {
  return positionsOf(rows).filter((r) => r.assetClass === 'crypto' && r.provider !== 'coingecko' && r.provider !== 'manual' && r.symbol && !CRYPTO_PAIR.test(r.symbol))
}

/** Instruments held in more than one account (same ticker), with what they add up to. */
export function sharedInstruments(rows, netWorth) {
  const by = new Map()
  for (const r of positionsOf(rows)) {
    if (!r.symbol || r.provider === 'manual') continue
    const g = by.get(r.symbol) ?? []
    g.push(r)
    by.set(r.symbol, g)
  }
  return [...by.values()]
    .filter((g) => new Set(g.map((r) => r.accountId)).size > 1)
    .map((g) => ({ name: g[0].name, symbol: g[0].symbol, accounts: g.map((r) => r.account), value: sum(g), weight: netWorth > 0 ? sum(g) / netWorth : 0 }))
    .sort((a, b) => b.value - a.value)
}

/** A fund by the look of its name ("... UCITS ETF", "... Indeks"): only used to list names, never to classify. */
export const looksLikeFund = (row) => row.assetClass === 'etf' || /\b(etf|ucits|indeks|index|fund|invest|kl\b)/i.test(row.name)

// ---- rule-based flags ---------------------------------------------------------------------------------------------------------------

export const RULES = {
  positionDayMove: 0.05, // a live position moved 5% or more today
  portfolioDayMove: 0.015, // net worth moved 1.5% or more today (live positions only)
  singleStock: 0.2, // one stock or crypto position above 20% of net worth
  singlePosition: 0.25, // any single position above 25%
  topFive: 0.6, // the 5 largest positions above 60%
  drift: 0.1, // an asset class 10 points off the user's target
  loss: 0.2, // a position 20% or more below its cost
  history1d: 0.05, // recorded net worth changed 5% or more over a day
  history7d: 0.1, // ... or 10% over a week
}

/**
 * @param {object} p  { rows, valuation, targets?, historyPoints?, now?, feed? }
 * @returns {{ kind: 'data'|'market'|'concentration'|'allocation', text: string }[]} strongest first; each says which rule fired
 */
export function portfolioFlags({ rows, valuation: v, targets, historyPoints, now = Date.now(), feed }, fmt) {
  const { money, pct, share, signed, name } = fmt
  const names = (rows) => rows.slice(0, 6).map(name).join('; ') + (rows.length > 6 ? `; and ${rows.length - 6} more` : '') // never a wall of names
  const flags = []
  const nw = v.netWorth
  const prov = priceProvenance(rows, nw)
  const positions = positionsOf(rows)

  // data: these change what every other number means
  if (prov.unresolved.rows.length) flags.push({ kind: 'data', text: `${prov.unresolved.rows.length} position(s) have no price because no ticker could be matched, so they count as 0 (${names(prov.unresolved.rows)}).` })
  if (prov.noQuote.rows.length) flags.push({ kind: 'data', text: `${prov.noQuote.rows.length} position(s) have a ticker but no price came back (${names(prov.noQuote.rows)}).` })
  if (prov.imported.rows.length) flags.push({ kind: 'data', text: `${prov.imported.rows.length} position(s) are valued at an imported or typed price, not a live one (${names(prov.imported.rows)}); ${share(prov.imported.weight)} of net worth rests on them.` })
  if (prov.stale.rows.length) flags.push({ kind: 'data', text: `${prov.stale.rows.length} position(s) show the last good market price because the refresh failed (${names(prov.stale.rows)}).` })
  const suspects = classSuspects(rows)
  if (suspects.length) flags.push({ kind: 'data', text: `${suspects.length} position(s) worth ${money(sum(suspects))} (${share(nw > 0 ? sum(suspects) / nw : 0)} of net worth) are classed Crypto but are priced as listed securities under ordinary tickers (${suspects.slice(0, 4).map((r) => r.symbol).join(', ')}${suspects.length > 4 ? ', ...' : ''}): the Crypto share is probably overstated.` })
  if (feed?.fxSource === 'fallback') flags.push({ kind: 'data', text: 'Exchange rates are an approximate built-in fallback, not live rates, so foreign-currency values are approximate.' })
  if (feed?.status === 'error') flags.push({ kind: 'data', text: 'The price feed returned nothing on its last try.' })

  // market: what moved
  for (const r of positions.filter((x) => x.live && x.dayChangePct != null && Math.abs(x.dayChangePct) >= RULES.positionDayMove).sort((a, b) => Math.abs(b.dayChangePct) - Math.abs(a.dayChangePct)).slice(0, 4)) {
    flags.push({ kind: 'market', text: `${name(r)} moved ${pct(r.dayChangePct)} today (${signed(r.dayChange)}); rule: a live position moving ${(RULES.positionDayMove * 100).toFixed(0)}% or more.` })
  }
  if (v.dayChangePct != null && Math.abs(v.dayChangePct) >= RULES.portfolioDayMove) flags.push({ kind: 'market', text: `Net worth is ${pct(v.dayChangePct)} today over its live-priced positions; rule: ${(RULES.portfolioDayMove * 100).toFixed(1)}% or more.` })
  const h = historyChanges(historyPoints, nw, now).changes
  for (const [days, limit] of [[1, RULES.history1d], [7, RULES.history7d]]) {
    const c = h.find((x) => x.days === days)
    if (c && Math.abs(c.pct) >= limit) flags.push({ kind: 'market', text: `Recorded net worth changed ${pct(c.pct)} over ${days === 1 ? '1 day' : '1 week'} (${signed(c.change)}); this can include deposits, withdrawals or edits, not only the market. Rule: ${(limit * 100).toFixed(0)}% or more.` })
  }
  for (const r of positions.filter((x) => x.pnlPct != null && x.pnlPct <= -RULES.loss).sort((a, b) => a.pnlPct - b.pnlPct).slice(0, 3)) {
    flags.push({ kind: 'market', text: `${name(r)} is ${pct(r.pnlPct)} against its cost (${signed(r.pnl)}); rule: ${(RULES.loss * 100).toFixed(0)}% or more below cost.` })
  }

  // concentration
  const c = concentration(rows, nw)
  if (c.top && c.topShare >= RULES.singlePosition) flags.push({ kind: 'concentration', text: `${name(c.top)} is ${share(c.topShare)} of net worth; rule: any single position above ${(RULES.singlePosition * 100).toFixed(0)}%.` })
  else if (c.top && c.top.assetClass !== 'etf' && c.topShare >= RULES.singleStock) flags.push({ kind: 'concentration', text: `${name(c.top)} is ${share(c.topShare)} of net worth; rule: a single stock or coin above ${(RULES.singleStock * 100).toFixed(0)}%.` })
  if (c.top5 != null && c.top5 >= RULES.topFive) flags.push({ kind: 'concentration', text: `The 5 largest positions are ${share(c.top5)} of net worth; rule: above ${(RULES.topFive * 100).toFixed(0)}%.` })
  const shared = sharedInstruments(rows, nw)
  if (shared.length) flags.push({ kind: 'concentration', text: `Held in more than one account (the total is the real exposure): ${shared.slice(0, 4).map((s) => `${s.name} in ${s.accounts.join(' + ')} = ${money(s.value)}, ${share(s.weight)}`).join('; ')}.` })

  // allocation vs the user's own targets
  if (targets?.valid && nw > 0) {
    for (const r of rebalancePlan(v.allocation, nw, targets).filter((x) => Math.abs(x.drift) >= RULES.drift)) flags.push({ kind: 'allocation', text: `${CLASS_META[r.assetClass]?.label ?? r.assetClass} is ${share(r.actual)} of net worth against your target of ${share(r.target)}, ${Math.abs(r.drift * 100).toFixed(1)} points ${r.drift < 0 ? 'under' : 'over'}; rule: ${(RULES.drift * 100).toFixed(0)} points or more off target.` })
  }
  return flags
}

// ---- what the exposure data can say -----------------------------------------------------------------------------------------------

/**
 * The four kinds of exposure are different things and the stored data supports them very differently. This is the single source of truth for that:
 * `available` is what the data really holds, `note` says in plain words what is missing.
 */
export const EXPOSURE = {
  asset_type: { available: true, note: 'Asset class (stocks, ETFs/funds, crypto, cash) is stored for every position and balance.' },
  sector: { available: false, note: 'Positions carry no sector or industry field, and neither does the source data (only asset class, ticker, name, currency and price). The sector baskets in Settings are market-watch lists, not a classification of holdings. A fund\'s own sector breakdown is not stored either.' },
  geography: { available: false, note: 'Positions carry no country or region field. The only related fact is the currency each position trades in, which is not where a company earns its money or what a fund invests in.' },
  index: { available: 'names', note: 'The underlying index is not stored as data. It exists only as text inside a fund\'s own name (for example "... MSCI Europe ..."), when the name states one.' },
}

export const ASSET_CLASS_LABEL_NOTE = 'Asset class is the type of instrument (stock, ETF/fund, crypto, cash). It says nothing about sector, country or index.'

