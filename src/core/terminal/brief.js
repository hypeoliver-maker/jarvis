import { buildAssetRows } from '../lib/assets.js'
import { CLASS_META } from '../config/portfolios.js'
import { formatDate, formatMoney, formatPct, formatShare, formatSigned } from '../lib/format.js'
import { formatDuration } from '../lib/markets.js'
import { allPricesLive, classSuspects, priceProvenance, priceStatus, RULES } from '../lib/checkup.js'
import { ago } from '../lib/dataHealth.js'
import { concentration, currencyExposure, dataQuality, dayContributors, historyChanges, pnlSummary, positionsOf } from '../lib/insights.js'
import { rebalancePlan } from '../lib/rebalance.js'

// The DATA block the model answers from: the user's portfolio as labelled, verified facts. Everything a model would otherwise have to
// calculate (shares, P&L, concentration, what moved today, history, drift from targets) is computed here in code. Pure.

const POSITION_CHARS = 7_500 // ~2k tokens of position rows; the rest is summarised in one line and reachable through the "holdings" tool
const MARKET_WORDS = /market|news|headline|mover|moving|event|earning|dividend|watchlist|happening|nyhed|børs|marked|udbytte|regnskab|vinder|taber/i

/** Does the question need the outside-world data (headlines, watchlist movers, calendar)? Kept out of the prompt otherwise: it distracts a small model. */
export const wantsMarket = (question) => MARKET_WORDS.test(question ?? '')

/**
 * Which analysis sections a question is actually about. Every extra section is context the model must read (~200 tokens/s when it is
 * not already cached), so a question that is clearly about one thing gets that section and the always-present core (overview, data quality, allocation, accounts, positions,
 * balances) - not all nine. A question that names no recognisable topic gets everything, as before: pruning must never be the reason an
 * answer says "not in your data" for something that is. Returns null (= everything) or the set of wanted topics.
 * NOTE: askAi does not use this today - measured, per-question sections pruned almost nothing and cost more in re-reading than they saved
 * (see CLAUDE.md "Tuning for gpt-oss:20b"); it is kept, tested, for a model or prompt budget where the pruning would be real.
 */
// Whole-word matches, Unicode-aware: \b does not see å/æ/ø, so the boundary is "not next to another letter".
const W = (alternatives) => new RegExp(`(?<![\\p{L}])(?:${alternatives.source})(?![\\p{L}])`, 'iu')
const TOPICS = {
  exposure: W(/sectors?|sektor\p{L}*|industr\p{L}+|countr\p{L}+|regions?|geograph\p{L}*|geografi\p{L}*|regioner|index\p{L}*|indices|indeks|exposed?|exposure|asset (?:types?|class\p{L}*)|aktivtyp\p{L}*|aktivklasse\p{L}*/u),
  target: W(/targets?|rebalanc\p{L}*|drift|allocation|mål|fordeling|balance/u),
  pnl: W(/profit|loss|losses|p&l|pnl|gains?|returns?|worst|best|perform\p{L}*|winners?|losers?|tab\p{L}*|gevinst|afkast|underperform\p{L}*/u),
  concentration: W(/concentrat\p{L}*|diversif\p{L}*|risk\p{L}*|spread|biggest|largest|smallest|top|overweight|koncentr\p{L}*|risiko|største|mindste/u),
  moved: W(/today|moved?|moving|movers?|contribut\p{L}*|drivers?|i dag|bevæg\p{L}*|ændring\p{L}*|change\p{L}*/u),
  history: W(/history|historic\p{L}*|developed|development|trend|week|month|year|quarter|over time|since|last|historik|uge|måned|år|udvikl\p{L}*/u),
}
// "Should I sell X?" is answered from that holding's size, share, profit or loss and today's move (SYSTEM rule 5): those three sections.
const ADVICE_WORDS = W(/should i|shall i|must i|skal jeg|bør jeg|burde jeg|buy|sell|køb|sælg/u)
export function topicsOf(question) {
  const q = String(question ?? '')
  if (!q) return null
  const hit = new Set(Object.entries(TOPICS).filter(([, re]) => re.test(q)).map(([k]) => k))
  if (ADVICE_WORDS.test(q)) ['pnl', 'moved', 'concentration'].forEach((t) => hit.add(t))
  return hit.size ? hit : null
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** "Novo Nordisk B (NOVO-B.CO)"; a snapshot or a coin whose id is its own name is not repeated. */
export function nameOf(r) {
  const sym = r.symbol
  return !sym || !r.name || sym.toLowerCase() === r.name.toLowerCase() ? clip(r.name || sym || '?', 60) : `${clip(r.name, 44)} (${sym})`
}

const pnlText = (r) => (r.pnl != null ? `P&L ${formatSigned(r.pnl)} (${formatPct(r.pnlPct)})` : `P&L n/a (${r.priced ? 'no cost basis' : 'unpriced'})`)

/** What this position's price rests on. Only LIVE is a live market price; an imported or typed price is never to be called live. */
export function priceTag(r) {
  switch (priceStatus(r)) {
    case 'live': return 'price LIVE'
    case 'stale': return 'price STALE (last good market price, refresh failed)'
    case 'imported': return `price IMPORTED (${r.snapshotAt ? `file ${formatDate(r.snapshotAt)}` : 'typed'}, not live)`
    default: return 'NO PRICE (counted as 0)'
  }
}

/** One asset row as a line of text: a position (price, day change, P&L, warnings) or a typed balance. */
export function positionLine(r, i, netWorth) {
  if (r.kind === 'balance') return `${i + 1}. ${r.name} (typed balance) | ${r.account} | ${CLASS_META[r.assetClass]?.label ?? r.assetClass} | ${formatMoney(r.value)} = ${formatShare(netWorth > 0 ? r.value / netWorth : 0)}`
  const day = r.live && r.dayChangePct != null ? `today ${formatPct(r.dayChangePct)} (${formatSigned(r.dayChange)})` : 'today n/a'
  return `${i + 1}. ${nameOf(r)} | ${r.account} | ${CLASS_META[r.assetClass]?.label ?? r.assetClass} | ${formatMoney(r.value)} = ${formatShare(netWorth > 0 ? r.value / netWorth : 0)} | ${priceTag(r)} | ${day} | ${pnlText(r)}`
}

function accountLine(p, netWorth, rows) {
  const mine = rows.filter((r) => r.accountId === p.id)
  const mix = Object.entries(p.byClass).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${CLASS_META[c].label} ${formatShare(p.total > 0 ? v / p.total : 0)}`).join(', ')
  const day = p.dayChangePct != null ? `today ${formatSigned(p.dayChange)} (${formatPct(p.dayChangePct)}, over its ${p.liveCount} live-priced position${p.liveCount === 1 ? '' : 's'})` : 'today n/a (no live-priced positions)'
  const pnl = p.costCount ? `P&L ${formatSigned(p.pnl)} (${formatPct(p.pnlPct)}; cost known for ${p.costCount} of ${p.trackedCount} positions)` : 'P&L n/a'
  return `- ${p.name} (${p.kind}): ${formatMoney(p.total)} = ${formatShare(netWorth > 0 ? p.total / netWorth : 0)} of net worth | ${mine.filter((r) => r.kind === 'position').length} positions | ${day} | ${pnl} | mix: ${mix || 'empty'}`
}

const daysOld = (t, now) => Math.max(0, Math.round((now - t) / 86_400_000))

/**
 * What the numbers rest on, as plain sentences: the verdict first, then LIVE / STALE / IMPORTED / NO PRICE, typed balances, exchange rates and the
 * feed, then the smaller caveats. Nothing here is a "position": these are facts about how far the numbers can be trusted.
 */
export function qualityLines(v, rows, { feed, now = Date.now() } = {}) {
  const q = dataQuality(rows)
  const nw = v.netWorth
  const prov = priceProvenance(rows, nw)
  const LIST_MAX = 8 // a portfolio with hundreds of imported positions must not fill the prompt with their names
  const capped = (list, f) => list.slice(0, LIST_MAX).map(f).join('; ') + (list.length > LIST_MAX ? `; and ${list.length - LIST_MAX} more` : '')
  const where = (list) => capped(list, (r) => `${nameOf(r)} [${r.account}]`)
  const s = (n, one, many) => `${n} ${n === 1 ? one : many}`
  const share = (p) => formatShare(p.weight)
  const out = []

  const notLive = [
    ...prov.imported.rows.map((r) => `${nameOf(r)} [IMPORTED ${r.snapshotAt ? `file ${formatDate(r.snapshotAt)}` : 'typed'}]`),
    ...prov.stale.rows.map((r) => `${nameOf(r)} [STALE]`),
    ...[...prov.unresolved.rows, ...prov.noQuote.rows].map((r) => `${nameOf(r)} [NO PRICE]`),
  ]
  out.push(allPricesLive(rows)
    ? `Verdict: all prices are live. Every one of the ${q.positions} positions has a LIVE market price.`
    : `Verdict: NOT all prices are live. ${prov.live.rows.length} of ${q.positions} positions have a LIVE market price. The ${notLive.length} that do not: ${notLive.slice(0, 8).join('; ')}${notLive.length > 8 ? `; and ${notLive.length - 8} more` : ''}.`)
  const age = feed?.lastUpdated ? `the market feed last answered ${ago(now - feed.lastUpdated)} ago (status ${feed.status})` : feed ? 'the market feed has not answered yet' : ''
  out.push(`LIVE market prices: ${s(prov.live.rows.length, 'position', 'positions')}, ${formatMoney(prov.live.value)} = ${share(prov.live)} of net worth${age ? `; ${age}` : ''}. A live price on a closed exchange is that exchange's last trade.`)
  if (prov.stale.rows.length) out.push(`STALE: ${s(prov.stale.rows.length, 'position shows', 'positions show')} the last good market price because the refresh failed (${formatMoney(prov.stale.value)} = ${share(prov.stale)}): ${where(prov.stale.rows)}.`)
  if (prov.imported.rows.length) {
    const note = (r) => `${nameOf(r)} [${r.account}] (${r.snapshotAt ? `from a file dated ${formatDate(r.snapshotAt)}, ${daysOld(r.snapshotAt, now)} day(s) old` : 'typed by the user'}${r.unresolved ? `; no ticker matched: ${r.unresolved}` : ''})`
    out.push(`IMPORTED or typed prices, NOT live (no day change, may be out of date): ${s(prov.imported.rows.length, 'position', 'positions')}, ${formatMoney(prov.imported.value)} = ${share(prov.imported)} of net worth: ${capped(prov.imported.rows, note)}.`)
  }
  if (prov.unresolved.rows.length) out.push(`UNRESOLVED, NO PRICE: ${s(prov.unresolved.rows.length, 'position has', 'positions have')} no matching ticker and count${prov.unresolved.rows.length === 1 ? 's' : ''} as 0, so net worth and the allocation are UNDERSTATED by whatever ${prov.unresolved.rows.length === 1 ? 'it is' : 'they are'} worth: ${capped(prov.unresolved.rows, (r) => `${nameOf(r)} [${r.account}] (${r.unresolved})`)}.`)
  if (prov.noQuote.rows.length) out.push(`NO PRICE though a ticker exists: ${s(prov.noQuote.rows.length, 'position', 'positions')} got no quote from the feed (or it has not loaded yet) and count as 0: ${where(prov.noQuote.rows)}.`)
  if (prov.balances.rows.length) out.push(`TYPED BALANCES: ${formatMoney(prov.balances.value)} = ${share(prov.balances)} of net worth are lump sums the user typed in (cash, or a class total); they are not market prices.`)
  if (feed?.fxSource === 'fallback') out.push('EXCHANGE RATES are an approximate built-in fallback, not live rates: values in foreign currencies are approximate.')
  const suspects = classSuspects(rows)
  if (suspects.length) out.push(`ASSET CLASS looks wrong: ${s(suspects.length, 'position is', 'positions are')} classed Crypto (${formatMoney(suspects.reduce((a, r) => a + r.value, 0))}) but priced as listed securities under ordinary tickers (${suspects.slice(0, 5).map((r) => r.symbol).join(', ')}${suspects.length > 5 ? ', ...' : ''}). The Crypto share is probably overstated and Stocks/ETFs understated; the stored class is not verified.`)
  const noPnl = q.positions - v.byPortfolio.reduce((s2, p) => s2 + p.costCount, 0)
  if (noPnl > 0) out.push(`${noPnl} of ${q.positions} positions have no P&L figure (no cost basis or no price), so total P&L covers only the rest.`)
  out.push(`The day change covers only ${q.live} of ${q.positions} positions: the ones with a live market price.`)
  return out
}

function marketLines({ movers, news, events, markets }, held) {
  const out = []
  const mine = (sym) => (held.has(String(sym).toUpperCase()) ? ' (YOU HOLD THIS)' : '')
  const rows = movers?.data?.rows ?? []
  if (rows.length) out.push(`Watchlist movers today: ${rows.slice(0, 6).map((r) => `${r.symbol} ${formatPct(r.changePct)}${mine(r.symbol)}`).join('; ')}${rows.length > 6 ? `; worst: ${rows.slice(-3).map((r) => `${r.symbol} ${formatPct(r.changePct)}${mine(r.symbol)}`).join('; ')}` : ''}.`)
  const items = news?.data?.items ?? []
  if (items.length) out.push(`Headlines: ${items.slice(0, 6).map((n) => `"${n.title}" (${n.source})`).join('; ')}.`)
  const ev = events?.data?.events ?? []
  if (ev.length) out.push(`Upcoming events: ${ev.slice(0, 6).map((e) => `${e.date} ${e.symbol} ${e.kind}${e.detail ? ` ${e.detail}` : ''}${mine(e.symbol)}`).join('; ')}.`)
  if (markets?.length) out.push(`Exchanges: ${markets.map((m) => `${m.name} ${m.open ? 'open' : 'closed'}, ${m.open ? 'closes' : 'opens'} in ${formatDuration(m.minutesToChange)}`).join('; ')}.`)
  return out.length ? out : ['No market data loaded yet.']
}

/**
 * @param {object} ctx  the terminal context: valuation, portfolios, targets, historyPoints, now, and the market feeds
 * @param {{market?: boolean, question?: string, positionChars?: number, coreOnly?: boolean}} [opts]  market: add the headlines / movers / events
 *   section (default: when the question asks for it). question: which analysis sections to add after the core (see topicsOf). coreOnly: just
 *   the part that is the same for every question - what a call that must share the answer's cached prefix (the planner) is given.
 * @returns {string}
 */
/** The concentration rules applied in code, so the model reports a verdict instead of inventing a "read" from bare numbers. */
function concentrationVerdict(c) {
  const pct = (x) => `${(x * 100).toFixed(0)}%`
  const hit = c.topShare >= RULES.singlePosition || (c.top.assetClass !== 'etf' && c.topShare >= RULES.singleStock) || c.top5 >= RULES.topFive
  return `Rule check (general rules of thumb, not portfolio data): concentrated means one position above ${pct(RULES.singlePosition)} of net worth, or one single stock above ${pct(RULES.singleStock)}, or the 5 largest above ${pct(RULES.topFive)}. Result: ${hit ? 'CONCENTRATED by these rules' : 'NOT concentrated by these rules'} (largest position ${formatShare(c.topShare)}, the 5 largest ${formatShare(c.top5)}).`
}

export function buildBrief(ctx, { question = '', market = wantsMarket(question), positionChars = POSITION_CHARS, coreOnly = false } = {}) {
  const { valuation: v, targets, historyPoints, now = Date.now() } = ctx
  const rows = buildAssetRows(v)
  const positions = positionsOf(rows).sort((a, b) => b.value - a.value)
  const balances = rows.filter((r) => r.kind === 'balance')
  const nw = v.netWorth
  // Two parts, in this order: the CORE (the same for every question) and then the TAIL (the sections this question is about, then the
  // market section if asked). The model reads the prompt at only ~200 tokens/s on a partly CPU-bound machine, and Ollama re-reads only
  // what follows the first token that differs from the previous request - so a core that never changes between questions is read once
  // and reused, and only the tail (a few hundred tokens) is new each time. Before this split every question that pruned sections
  // differently re-read the whole ~3.5k-token block (~17 s).
  const core = []
  const tail = []
  const put = (into) => (title, ...body) => into.push(`${title}\n${body.flat().filter(Boolean).join('\n')}`)
  const addCore = put(core)
  const addTail = put(tail)
  const topics = topicsOf(question) // null = no recognisable topic: send every section
  const want = (t) => !topics || topics.has(t)

  addCore('== OVERVIEW ==',
    `Base currency ${v.baseCurrency}; amounts without a currency code are in it. A "position" is one instrument with a quantity; a "balance" is a typed lump sum per asset class (no price, no day change).`,
    `Net worth ${formatMoney(nw)}. Today ${v.dayChangePct != null ? `${formatSigned(v.dayChange)} (${formatPct(v.dayChangePct)})` : 'n/a'}. ${positions.length} positions, ${balances.length} balances, ${v.byPortfolio.length} accounts.`)

  addCore('== DATA QUALITY (price status first: only LIVE means a live market price) ==', qualityLines(v, rows, ctx).map((line, i) => `${i + 1}) ${line}`))

  addCore('== ALLOCATION BY ASSET CLASS (the type of instrument: this is NOT sector, country or index) ==', v.allocation.map((a) => `${CLASS_META[a.assetClass].label} ${formatMoney(a.value)} (${formatShare(a.weight)})`).join('; ') + '.', classSuspects(rows).length ? `CAUTION: ${classSuspects(rows).length} positions classed Crypto are priced as listed securities (see DATA QUALITY): the Crypto share above is probably overstated.` : '')

  if (want('exposure')) addTail('== EXPOSURE: WHAT THE DATA CAN AND CANNOT SAY ==', 'Asset type (stock / ETF or fund / crypto / cash): in the data (ALLOCATION above).', 'Sector (technology, healthcare, energy ...): NOT in the data. Never estimate it.', 'Country or region: NOT in the data; only the currency each position trades in, which is not geography.', "Underlying index: only where a fund's own name states one.", 'These are four different things: answer only the one asked, never one with another.')

  if (!want('target')) {
    // not asked about: leave the section out entirely
  } else if (targets?.valid) {
    addTail('== TARGET ALLOCATION (set by the user; drift = actual minus target) ==',
      rebalancePlan(v.allocation, nw, targets).map((r) => `${CLASS_META[r.assetClass].label}: actual ${formatShare(r.actual)}, target ${formatShare(r.target)}, drift ${r.drift > 0 ? '+' : ''}${(r.drift * 100).toFixed(1)} pts, ${Math.abs(r.move) < 1 ? 'on target' : `${r.move > 0 ? 'would need +' : 'would need -'}${formatMoney(Math.abs(r.move))}`}`))
  } else addTail('== TARGET ALLOCATION ==', targets ? `Targets are set but invalid (they sum to ${targets.sum}%, not 100%).` : 'No target allocation is set.')

  addCore('== ACCOUNTS (largest first) ==', [...v.byPortfolio].sort((a, b) => b.total - a.total).map((p) => accountLine(p, nw, rows)))

  const pl = pnlSummary(rows)
  const short = (r) => `${nameOf(r)} ${formatSigned(r.pnl)} (${formatPct(r.pnlPct)})`
  if (want('pnl')) addTail('== PROFIT AND LOSS SINCE PURCHASE (positions with a cost basis and a price) ==', pl.count
    ? [`Total ${formatSigned(pl.pnl)} (${formatPct(pl.pct)}) over ${pl.count} of ${positions.length} positions.`, `Best: ${pl.best.map(short).join('; ')}.`, `Worst: ${pl.worst.map(short).join('; ')}.`, pl.losers.length ? `${pl.losers.length} position(s) are at a loss, together ${formatSigned(pl.loss)}: ${pl.losers.map(short).join('; ')}.` : 'No position is at a loss.']
    : 'No position has a cost basis, so there is no profit or loss figure.')

  const c = concentration(rows, nw)
  const fx = currencyExposure(rows, v.baseCurrency, nw)
  if (want('concentration')) addTail('== CONCENTRATION AND EXPOSURE ==',
    c.top ? `The largest position is ${nameOf(c.top)} at ${formatMoney(c.top.value)}, ${formatShare(c.topShare)} of net worth. The 3 largest positions together are ${formatShare(c.top3)} of net worth and the 5 largest ${formatShare(c.top5)} (of ${c.count} positions). The smallest priced position is ${nameOf(c.smallest)} at ${formatMoney(c.smallest.value)}, ${formatShare(c.smallestShare)}.` : 'No positions.',
    c.top ? concentrationVerdict(c) : '',
    'A fund or ETF spreads its money over many companies; a single stock does not.',
    fx.length > 1 ? `By currency: ${fx.map((f) => `${f.currency} ${formatShare(f.weight)}`).join(', ')}.` : '')

  const d = dayContributors(rows)
  if (want('moved') && d.top.length) addTail('== WHAT MOVED TODAY (largest contribution to net worth in money, up or down) ==', d.top.map((r, i) => `${i + 1}. ${nameOf(r)} ${formatSigned(r.dayChange)} (${formatPct(r.dayChangePct)})`))

  const h = historyChanges(historyPoints, nw, now)
  if (want('history')) addTail('== NET WORTH HISTORY (recorded by JARVIS) ==', h.changes.length
    ? [`Readings since ${formatDate(h.since)} (${h.readings}). Balances are typed in by hand, so a deposit, withdrawal or edit shows up as a change: these are changes in net worth, not market performance.`, ...h.changes.map((x) => `Over ${x.days === 1 ? '1 day' : x.days === 7 ? '1 week' : x.days === 30 ? '1 month' : '3 months'}: ${formatSigned(x.change)} (${formatPct(x.pct)}), from ${formatMoney(x.from)} on ${formatDate(x.on)}.`)]
    : 'Not enough recorded history to say how net worth changed over time.')

  // positions: as many as fit, biggest first
  let used = 0
  const shown = []
  for (const [i, r] of positions.entries()) {
    const line = positionLine(r, i, nw)
    if (used + line.length > positionChars && shown.length >= 10) break
    used += line.length
    shown.push(line)
  }
  const rest = positions.slice(shown.length)
  addCore(`== POSITIONS (largest first; share = of net worth; ${shown.length} of ${positions.length} shown) ==`,
    shown,
    rest.length ? `${rest.length} smaller positions not listed, together ${formatMoney(rest.reduce((s, r) => s + r.value, 0))}. Use the holdings tool to see them.` : '')
  if (balances.length) addCore('== BALANCES (typed lump sums) ==', balances.map((r) => `${r.name} | ${r.account} | ${formatMoney(r.value)} = ${formatShare(nw > 0 ? r.value / nw : 0)}`))

  if (market) {
    const held = new Set(positions.map((r) => String(r.symbol).toUpperCase()))
    addTail('== MARKET (use this section for questions about markets, news, movers and events. Watchlist movers and headlines are NOT portfolio holdings unless marked; headlines are listed, not causes) ==', marketLines(ctx, held))
  }
  return [...core, ...(coreOnly ? [] : tail)].join('\n\n')
}
