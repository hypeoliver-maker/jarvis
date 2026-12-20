import { BREAKDOWN_GROUPS, TABLE_SORTS, VIEW_META } from '../config/views.js'
import { CLASS_META } from '../config/portfolios.js'

// Turns "show me the table sorted by day", "chart 1w", "breakdown by account" ... into a patch for the view state.
// Pure and forgiving: unknown words are ignored, and the confirmation line says what was actually understood.

const VIEW_WORDS = { chart: 'chart', graph: 'chart', diagram: 'chart', table: 'table', tabel: 'table', holdings: 'table', positions: 'table', breakdown: 'breakdown', detail: 'breakdown', details: 'breakdown', detailed: 'breakdown' }

/** Matches a request for one of the central views, with the usual filler ("show me the ...", "portfolio chart"). */
export const VIEW_INTENT = /^(?:(?:show|open|view|switch(?: to)?|go to|display|see|vis|åbn)\s+)?(?:(?:me|the|my|a|an|portfolio|net ?worth|value)\s+)*(chart|graph|diagram|table|tabel|holdings|positions|breakdown|details?|detailed)\b/i

const RANGE_WORDS = [
  [/\b(1d|day|today|24h)\b/, '1D'],
  [/\b(1w|week|7d)\b/, '1W'],
  [/\b(1m|month|30d)\b/, '1M'],
  [/\b(1y|year|12m)\b/, '1Y'],
  [/\b(all|max|everything)\b/, 'ALL'],
]

const SORT_WORDS = [
  [/\b(value|worth|size|amount|værdi|størrelse)\b/, 'value'],
  [/\b(day|today|change|movement)\b/, 'day'],
  [/\b(pnl|p&l|profit|gain|return)\b/, 'pnl'],
  [/\b(name|asset|symbol|ticker|alphabet\w*)\b/, 'name'],
  [/\b(account|portfolio)\b/, 'account'],
  [/\b(class|type)\b/, 'class'],
]

export const CLASS_WORDS = [
  [/\b(stocks?|equit(?:y|ies)|aktier?)\b/, 'stock'],
  [/\betfs?\b/, 'etf'],
  [/\b(crypto|krypto|coins?|bitcoin)\b/, 'crypto'],
  [/\b(cash|kontanter)\b/, 'cash'],
]

const first = (text, table) => table.find(([re]) => re.test(text))?.[1] ?? null

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Which account does the text name? The whole name, or any word of it ("harbor" finds "Harbor Bank"). A whole-name match beats a
 * partial one, then the longest match wins. If two accounts still tie ("bank" fits both "Harbor Bank" and "Summit Bank") it is
 * ambiguous, so nothing is guessed.
 * @returns {{ portfolio: {id: string, name: string}, matched: string } | null}
 */
export function findAccount(text, portfolios) {
  const scored = portfolios.map((p) => {
    const name = p.name.trim().toLowerCase()
    const candidates = [name, ...name.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3)]
    let best = null
    for (const c of candidates) {
      if (!c || !new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(c)}(?![\\p{L}\\p{N}])`, 'u').test(text)) continue
      const score = (c === name ? 1000 : 0) + c.length
      if (!best || score > best.score) best = { matched: c, score }
    }
    return { portfolio: p, ...best }
  }).filter((s) => s.matched)
  if (!scored.length) return null
  const top = Math.max(...scored.map((s) => s.score))
  const winners = scored.filter((s) => s.score === top)
  return winners.length === 1 ? { portfolio: winners[0].portfolio, matched: winners[0].matched } : null
}

/**
 * @param {string} input     the raw command
 * @param {{id: string, name: string}[]} portfolios
 * @returns {{ patch: object, summary: string } | null}  null when the text is not a view request
 */
export function parseViewCommand(input, portfolios = []) {
  const m = input.trim().toLowerCase().match(VIEW_INTENT)
  if (!m) return null
  const center = VIEW_WORDS[m[1]]
  const rest = input.trim().toLowerCase().slice(m[0].length)

  if (center === 'chart') {
    const chartRange = first(rest, RANGE_WORDS)
    return { patch: { center, ...(chartRange && { chartRange }) }, summary: `Showing the chart${chartRange ? ` (${chartRange})` : ''}.` }
  }

  if (center === 'breakdown') {
    let by = null
    if (/\basset ?class|\bclass(es)?\b|\btype\b/.test(rest)) by = 'class'
    else if (/\b(accounts?|portfolios?|konto|konti)\b/.test(rest)) by = 'account'
    else if (/\b(holdings?|positions?|assets?|stocks?)\b/.test(rest)) by = 'holding'
    return { patch: { center, ...(by && { breakdown: { by } }) }, summary: `Showing the breakdown${by ? ` by ${BREAKDOWN_GROUPS[by].label.toLowerCase()}` : ''}.` }
  }

  // table: an account, an asset class, a sort column and direction
  const found = findAccount(rest, portfolios)
  const account = found?.portfolio
  const text = found ? rest.replace(found.matched, ' ') : rest

  const sortText = text.match(/\b(?:sort(?:ed)?|sorter(?:et)?|order(?:ed)?|rank(?:ed)?|by|efter)\b(.*)/)?.[1]
  const sort = sortText ? first(sortText, SORT_WORDS) : null
  const dir = /\b(asc|ascending|lowest|smallest|worst|a-z)\b/.test(text) ? 'asc' : /\b(desc|descending|highest|largest|biggest|best|z-a)\b/.test(text) ? 'desc' : null
  const clearFilters = /\b(all|everything|reset|clear)\b/.test(text) && !account
  const assetClass = first(sortText != null ? text.slice(0, text.indexOf(sortText)) : text, CLASS_WORDS)

  const table = {}
  if (account) table.account = account.id
  else if (clearFilters) table.account = 'all'
  if (assetClass) table.assetClass = assetClass
  else if (clearFilters) table.assetClass = 'all'
  if (sort) {
    table.sort = sort
    table.dir = dir ?? TABLE_SORTS[sort].first
  } else if (dir) table.dir = dir

  const parts = []
  if (account) parts.push(`account ${account.name}`)
  if (assetClass) parts.push(CLASS_META[assetClass].label.toLowerCase())
  if (sort) parts.push(`sorted by ${TABLE_SORTS[sort].label.toLowerCase()} ${table.dir === 'asc' ? '(low to high)' : '(high to low)'}`)
  if (!sort && dir) parts.push(dir === 'asc' ? 'ascending' : 'descending')
  if (clearFilters && !parts.length) parts.push('filters cleared')
  return { patch: { center, ...(Object.keys(table).length && { table }) }, summary: `Showing the ${VIEW_META.table.title.toLowerCase()} table${parts.length ? `: ${parts.join(', ')}` : ''}.` }
}
