import { buildAssetRows, sortRows } from '../lib/assets.js'
import { formatMoney, formatNumber, formatPct, formatShare, formatSigned, numberSeparators } from '../lib/format.js'
import { CLASS_META } from '../config/portfolios.js'
import { classSuspects, EXPOSURE, looksLikeFund, portfolioFlags, RULES } from '../lib/checkup.js'
import { concentration, currencyExposure, dataQuality, dayContributors, positionsOf } from '../lib/insights.js'
import { nameOf, positionLine, qualityLines } from './brief.js'
import { valuesOf } from './grounding.js'
import { CLASS_WORDS, findAccount } from './viewCommand.js'

// Read-only tools the assistant can ask for. A language model is poor at arithmetic and at scanning a long list, so the dashboard does
// those parts exactly and hands the result back as text. Nothing here changes any state. Pure.
//   deposit   "what if I add 100000 to crypto": the new value, share and net worth
//   scenario  "what if crypto falls 30%"        calc  any other arithmetic         holdings  a full listing of an account / class / holding, sortable (best, worst, biggest, smallest)
//   market    (handled by the brief: it switches the headlines / movers / events section on)
//   overview  the handful of facts a summary of the whole portfolio is built from
//   exposure  asset type / sector / geography / index: four different things; says plainly when the data holds none
//   unusual   rule-based flags (each states its rule and threshold), never a vague "looks odd"
//   quality   what every price rests on (live / stale / imported / none) and every known problem with the numbers (unpriced or imported positions, missing cost basis), so the answer lists them all

export const TOOL_NAMES = ['scenario', 'deposit', 'calc', 'holdings', 'market', 'quality', 'overview', 'exposure', 'unusual']
export const EXPOSURE_DIMENSIONS = ['asset_type', 'sector', 'geography', 'index']

// ---- calc: a small arithmetic parser (no eval) -----------------------------------------------------------------------------------

/** "1.234,5" / "1,234.5" / "0.3" / "30" -> a number, reading the separators the way the user's locale writes them. */
function parseNumber(token) {
  const values = valuesOf(token)
  if (values.length === 1) return values[0]
  const sep = token.match(/[.,]/)?.[0]
  return sep === numberSeparators().group ? values[1] : values[0] // "1.234": 1234 where "." groups thousands, 1.234 where it is a decimal point
}

export function calc(expression) {
  const src = String(expression ?? '').replace(/[×x]/g, '*').replace(/[÷]/g, '/').replace(/[−–]/g, '-').replace(/\s+/g, '')
  if (!src || src.length > 200 || /[^\d.,+\-*/()%]/.test(src)) throw new Error('not an arithmetic expression')
  const tokens = src.match(/\d[\d.,]*|[+\-*/()%]/g) ?? []
  if (tokens.join('') !== src) throw new Error('not an arithmetic expression')
  let i = 0
  const peek = () => tokens[i]
  const next = () => tokens[i++]

  function primary() {
    const t = next()
    if (t === '(') {
      const v = sum()
      if (next() !== ')') throw new Error('missing )')
      return v
    }
    if (t == null || !/^\d/.test(t)) throw new Error('unexpected ' + (t ?? 'end'))
    const n = parseNumber(t)
    if (!Number.isFinite(n)) throw new Error('bad number ' + t)
    return n
  }
  function unary() {
    if (peek() === '-') return next(), -unary()
    if (peek() === '+') return next(), unary()
    let v = primary()
    while (peek() === '%') next(), (v /= 100)
    return v
  }
  function product() {
    let v = unary()
    while (peek() === '*' || peek() === '/') v = next() === '*' ? v * unary() : v / unary()
    return v
  }
  function sum() {
    let v = product()
    while (peek() === '+' || peek() === '-') v = next() === '+' ? v + product() : v - product()
    return v
  }
  const result = sum()
  if (i !== tokens.length) throw new Error('unexpected ' + tokens[i])
  if (!Number.isFinite(result)) throw new Error('not a finite number')
  return result
}

// ---- finding what the user means: an asset class, an account, a holding ----------------------------------------------------------

/**
 * @returns {{ label: string, kind: 'all'|'class'|'account'|'holding', rows: object[] } | null}
 * An account named in full beats an asset-class word ("crypto wallet"), which beats a partial account name ("crypto"), which beats a holding.
 */
export function resolveTarget(text, ctx) {
  const t = String(text ?? '').trim().toLowerCase()
  if (!t) return null
  const rows = buildAssetRows(ctx.valuation)
  const acct = findAccount(t, ctx.portfolios ?? [])
  const inAccount = () => ({ label: acct.portfolio.name, kind: 'account', rows: rows.filter((r) => r.accountId === acct.portfolio.id) })
  if (acct && acct.matched === acct.portfolio.name.trim().toLowerCase()) return inAccount()
  if (/^(all|everything|the whole portfolio|my portfolio|portfolio|net ?worth|total|alt|hele)$/.test(t)) return { label: 'the whole portfolio', kind: 'all', rows }
  const cls = CLASS_WORDS.find(([re]) => re.test(t))?.[1]
  if (cls) return { label: CLASS_META[cls].label, kind: 'class', rows: rows.filter((r) => r.assetClass === cls) }
  if (acct) return inAccount()
  const hits = rows.filter((r) => r.kind === 'position' && (String(r.symbol).toLowerCase() === t || r.name.toLowerCase().includes(t) || String(r.symbol).toLowerCase().includes(t)))
  return hits.length ? { label: hits.map((r) => r.name).join(', '), kind: 'holding', rows: hits } : null
}

// ---- the tools --------------------------------------------------------------------------------------------------------------------

const knownNames = (ctx) => `Accounts: ${(ctx.portfolios ?? []).map((p) => p.name).join(', ')}. Asset classes: stocks, ETFs, crypto, cash.`

function scenario({ target, change_pct: pct }, ctx) {
  const nw = ctx.valuation.netWorth
  if (!Number.isFinite(pct) || Math.abs(pct) > 1000) return 'scenario: needs a percentage change, for example -30.'
  const hit = resolveTarget(target, ctx)
  if (!hit) return `scenario: nothing matches "${target}". ${knownNames(ctx)}`
  const base = hit.rows.reduce((s, r) => s + r.value, 0)
  const change = (base * pct) / 100
  const unpriced = hit.rows.filter((r) => r.kind === 'position' && !r.priced)
  return [
    `Scenario: ${hit.label} (currently ${formatMoney(base)}, ${formatShare(nw > 0 ? base / nw : 0)} of net worth) changes by ${pct > 0 ? '+' : ''}${pct}%.`,
    `Result: that part ${change < 0 ? 'falls' : 'rises'} by ${formatMoney(Math.abs(change))}; net worth would be ${formatMoney(nw + change)} (${formatPct(nw > 0 ? change / nw : null)}) instead of ${formatMoney(nw)}. Other assets are assumed unchanged.`,
    unpriced.length ? `Not included (no price): ${unpriced.map((r) => r.name).join(', ')}.` : '',
  ].filter(Boolean).join('\n')
}

function deposit({ target, amount }, ctx) {
  const nw = ctx.valuation.netWorth
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1e12) return 'deposit: needs an amount, for example 100000 (negative to withdraw).'
  const hit = resolveTarget(target, ctx)
  if (!hit) return `deposit: nothing matches "${target}". ${knownNames(ctx)}`
  const before = hit.rows.reduce((s, r) => s + r.value, 0)
  if (before + amount < 0) return `deposit: ${hit.label} holds ${formatMoney(before)}, so ${formatMoney(-amount)} cannot be withdrawn from it.`
  const total = nw + amount
  const lines = [
    `${amount > 0 ? 'Adding' : 'Withdrawing'} ${formatMoney(Math.abs(amount))} ${amount > 0 ? 'to' : 'from'} ${hit.label}: it goes from ${formatMoney(before)} (${formatShare(nw > 0 ? before / nw : 0)} of net worth) to ${formatMoney(before + amount)} (${formatShare(total > 0 ? (before + amount) / total : 0)} of a new net worth of ${formatMoney(total)}, which was ${formatMoney(nw)}). Everything else is unchanged.`,
  ]
  if (hit.kind === 'class') lines.push(`Split by asset class afterwards: ${ctx.valuation.allocation.map((a) => `${CLASS_META[a.assetClass].label} ${formatShare(total > 0 ? (a.value + (a.assetClass === hit.rows[0]?.assetClass ? amount : 0)) / total : 0)}`).join(', ')}.`)
  return lines.join('\n')
}

const SORT_LABEL = { value: 'value', day: "today's move in %", pnl: 'profit or loss since purchase in %' }

function holdings({ target, sort, order }, ctx) {
  const nw = ctx.valuation.netWorth
  const hit = resolveTarget(target, ctx)
  if (!hit) return `holdings: nothing matches "${target}". ${knownNames(ctx)}`
  const by = SORT_LABEL[sort] ? sort : 'value'
  const dir = order === 'low' ? 'asc' : 'desc'
  // a position with no price is not the "smallest": its value is unknown, so it goes last whatever the sort. Rows with no figure for the sort (no cost basis, no live price) also come last.
  const unknown = hit.rows.filter((r) => r.kind === 'position' && !r.priced)
  const sorted = [...sortRows(hit.rows.filter((r) => !unknown.includes(r)), { sort: by, dir }), ...unknown]
  const shown = sorted.slice(0, 40)
  const total = sorted.reduce((s, r) => s + r.value, 0)
  return [`Holdings in ${hit.label}: ${sorted.length} rows, together ${formatMoney(total)} = ${formatShare(nw > 0 ? total / nw : 0)} of net worth. Sorted by ${SORT_LABEL[by]}, ${dir === 'asc' ? 'lowest' : 'highest'} first (row 1 is the ${dir === 'asc' ? 'lowest' : 'highest'}; rows with no figure, and positions with no price, are last).`, ...shown.map((r, i) => positionLine(r, i, nw)), sorted.length > shown.length ? `(${sorted.length - shown.length} smaller rows not shown)` : ''].filter(Boolean).join('\n')
}

function overview(_, ctx) {
  const v = ctx.valuation
  const rows = buildAssetRows(v)
  const c = concentration(rows, v.netWorth)
  const q = dataQuality(rows)
  const mover = dayContributors(rows, 1).top[0]
  return [
    'Overview facts (write the summary from these, and only these):',
    `Net worth ${formatMoney(v.netWorth)} across ${v.byPortfolio.length} accounts and ${q.positions} positions.`,
    `Split by asset class: ${v.allocation.map((a) => `${CLASS_META[a.assetClass].label} ${formatShare(a.weight)}`).join(', ')}.`,
    c.top ? `Largest position: ${nameOf(c.top)}, ${formatShare(c.topShare)} of net worth.` : '',
    v.dayChangePct != null ? `Today: ${formatSigned(v.dayChange)} (${formatPct(v.dayChangePct)})${mover ? `, biggest mover ${nameOf(mover)} ${formatSigned(mover.dayChange)}` : ''}.` : '',
    q.unpriced.length ? `Caveat: ${q.unpriced.length} position(s) have no price and count as 0, so the total is understated.` : '',
  ].filter(Boolean).join('\n')
}

const fundLine = (r, nw) => `${nameOf(r)} | ${r.account} | ${formatMoney(r.value)} = ${formatShare(nw > 0 ? r.value / nw : 0)}`

function exposure({ dimension }, ctx) {
  const v = ctx.valuation
  const nw = v.netWorth
  const rows = buildAssetRows(v)
  const positions = positionsOf(rows)
  const fmtClass = v.allocation.map((a) => `${CLASS_META[a.assetClass].label} ${formatMoney(a.value)} (${formatShare(a.weight)})`).join('; ')
  const funds = positions.filter(looksLikeFund).sort((a, b) => b.value - a.value)
  const stocks = positions.filter((r) => !looksLikeFund(r) && r.assetClass !== 'crypto')
  const suspects = classSuspects(rows)
  const dim = EXPOSURE_DIMENSIONS.includes(dimension) ? dimension : 'asset_type'

  if (dim === 'asset_type') {
    const line = (a) => {
      const n = positions.filter((r) => r.assetClass === a.assetClass).length
      const typed = rows.filter((r) => r.kind === 'balance' && r.assetClass === a.assetClass).reduce((s, r) => s + r.value, 0)
      return `${CLASS_META[a.assetClass].label}: ${formatMoney(a.value)} = ${formatShare(a.weight)} of net worth (${[n ? `${n} position${n === 1 ? '' : 's'}` : '', typed ? `including ${formatMoney(typed)} typed as a balance` : ''].filter(Boolean).join(', ') || 'none'})`
    }
    return [
      'ASSET TYPE exposure (the type of instrument: stock, ETF or fund, crypto, cash. This is not sector, country or index):',
      ...v.allocation.map(line),
      suspects.length ? `CAUTION: ${suspects.length} position(s) worth ${formatMoney(suspects.reduce((a, r) => a + r.value, 0))} are classed Crypto but are priced as listed securities under ordinary tickers (${suspects.slice(0, 5).map((r) => r.symbol).join(', ')}): the Crypto share is probably overstated and the Stocks/ETFs shares understated. The stored class is not verified.` : '',
    ].filter(Boolean).join('\n')
  }

  const fundNames = funds.length ? funds.map((r) => fundLine(r, nw)) : ['(no fund or ETF positions)']
  if (dim === 'sector') {
    return [
      'SECTOR exposure: NOT AVAILABLE. ' + EXPOSURE.sector.note,
      'Nothing here is estimated: a sector is not guessed from a company name or from general knowledge. Say plainly that the sector split is not in the data.',
      `What exists instead - each a DIFFERENT thing, label it as such: (1) asset type: ${fmtClass}. (2) ${stocks.length} single stocks with no sector recorded: ${stocks.map((r) => nameOf(r)).join('; ') || 'none'}. (3) Fund and ETF names (their own words; a name is not a sector breakdown): ${funds.map((r) => nameOf(r)).join('; ') || 'none'}.`,
    ].join('\n')
  }
  if (dim === 'geography') {
    return [
      'GEOGRAPHIC exposure (country / region): NOT AVAILABLE. ' + EXPOSURE.geography.note,
      'Nothing here is estimated: a country is not guessed from a ticker suffix, a company name or general knowledge. Say plainly that the country/region split is not in the data.',
      `What exists instead - a DIFFERENT thing, the currency each position trades in (not geography): ${currencyExposure(rows, v.baseCurrency, nw).map((f) => `${f.currency} ${formatShare(f.weight)}`).join(', ')}.`,
      `Funds whose own name states a region or index (the name is the only evidence): ${funds.map((r) => nameOf(r)).join('; ') || 'none'}.`,
    ].join('\n')
  }
  return [
    'UNDERLYING INDEX exposure: ' + EXPOSURE.index.note,
    'Funds and ETFs, name as written | account | value | share of net worth (read the index from the NAME only; if the name states none, say so; do not infer holdings):',
    ...fundNames,
    'Single stocks and crypto have no underlying index.',
  ].join('\n')
}

function unusual(_, ctx) {
  const rows = buildAssetRows(ctx.valuation)
  const flags = portfolioFlags({ rows, valuation: ctx.valuation, targets: ctx.targets, historyPoints: ctx.historyPoints, now: ctx.now ?? Date.now(), feed: ctx.feed }, { money: formatMoney, pct: formatPct, share: formatShare, signed: formatSigned, name: nameOf })
  const rules = `day move of a live position >= ${RULES.positionDayMove * 100}%, net worth day move >= ${RULES.portfolioDayMove * 100}%, recorded 1-day change >= ${RULES.history1d * 100}% or 1-week >= ${RULES.history7d * 100}%, one position > ${RULES.singlePosition * 100}% (a stock > ${RULES.singleStock * 100}%), top 5 > ${RULES.topFive * 100}%, an asset class ${RULES.drift * 100} points off target, a position ${RULES.loss * 100}% below cost, plus every data problem`
  return [
    `Unusual-things check (rule-based: each flag names its rule; nothing here is a hunch). ${flags.length ? `${flags.length} flag${flags.length === 1 ? '' : 's'}:` : 'No flags.'}`,
    ...(flags.length ? flags.map((f, i) => `${i + 1}) [${f.kind}] ${f.text}`) : [`No flags: nothing crosses the fixed rules (${rules}).`]),
    'Not covered by this check: sector or region concentration (not in the data) and news.',
  ].join('\n')
}

/**
 * Tools the wording of a question makes certain, whatever the planner model chose. A small model is unreliable at noticing that "sectors" is not
 * "ETFs", or that "are my prices live" is a question about data provenance, so the words themselves route it.
 * @returns {{ tool: string, dimension?: string }[]}
 */
export const asksAboutLiveness = (text) => /\b(live|real.?time|stale|imported|fresh|up.?to.?date|delayed|realtid|levende|forsinket)\b|current prices?|aktuelle? (?:priser|kurser)/i.test(String(text ?? ''))

export function impliedTools(input) {
  const t = String(input ?? '')
  const out = []
  if (/\b(sectors?|sektor(?:er)?|industry|industries|branche[rn]?)\b/i.test(t)) out.push({ tool: 'exposure', dimension: 'sector' })
  else if (/\b(countr(?:y|ies)|regions?|geograph\w*|geografi\w*|regioner|lande|europe|usa|emerging)\b/i.test(t)) out.push({ tool: 'exposure', dimension: 'geography' })
  else if (/\b(asset (?:types?|class(?:es)?)|aktivtyper?|aktivklasse[rn]?|instrument types?|types? of (?:assets?|investments?))\b/i.test(t)) out.push({ tool: 'exposure', dimension: 'asset_type' })
  else if (/\b(index(?:es)?|indices|indeks|benchmarks?|tracks?)\b/i.test(t)) out.push({ tool: 'exposure', dimension: 'index' })
  if (asksAboutLiveness(t) || /\b(problems?|issues?|errors?|missing|unpriced|data quality|trust|reliable|problemer|fejl)\b/i.test(t)) out.push({ tool: 'quality' })
  if (/\b(unusual|strange|odd|weird|anomal\w*|noteworthy|abnormal|suspicious|usædvanlig\w*|mærkelig\w*|påfaldende|underlig\w*)\b|anything (?:wrong|off)|needs? attention/i.test(t)) out.push({ tool: 'unusual' })
  return out
}

function calculate({ expression }) {
  try {
    const v = calc(expression)
    return `Calculation: ${String(expression).trim()} = ${formatNumber(v, { maximumFractionDigits: 4 })}`
  } catch {
    return '' // a calculation the model garbled is dropped rather than shown to it: it would only echo the error
  }
}

/** @param {{ tool: string, target?: string, change_pct?: number, expression?: string }} call @returns {string} the result, as text for the model; failures are text too */
export function runTool(call, ctx) {
  switch (call?.tool) {
    case 'scenario': return scenario(call, ctx)
    case 'deposit': return deposit(call, ctx)
    case 'holdings': return holdings(call, ctx)
    case 'calc': return calculate(call)
    case 'quality': return ['Price status and data problems (only LIVE is a live market price):', ...qualityLines(ctx.valuation, buildAssetRows(ctx.valuation), ctx).map((l, i) => `${i + 1}) ${l}`)].join('\n')
    case 'exposure': return exposure(call, ctx)
    case 'unusual': return unusual(call, ctx)
    case 'overview': return overview(call, ctx)
    case 'market': return '' // the market section is added to the DATA block instead
    default: return ''
  }
}
