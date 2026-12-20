import { platform } from '../../../platform/index.js'
import { assessMatch, classOfType, describeName, fixMojibake, fold, queryVariants } from '../../lib/instrument.js'
import { cleanTicker, lookupName, looksLikeTicker } from '../../lib/tickers.js'
import { pool } from '../../lib/http.js'
import { fetchMeta } from './yahoo.js'

// Which market-data listing IS the instrument a file describes? Candidates come from the file's own symbol, the dictionary and Yahoo's
// search; each one is then checked against what Yahoo says the listing is (core/lib/instrument.js: share class, Acc / UCITS, the words of
// the name; and the currency it trades in). Only a listing that can be shown to be the same instrument is returned. Anything else is
// "unresolved" with the reason - never a similar instrument.

const cache = new Map()
export const clearResolveCache = () => cache.clear()

/** Yahoo's symbol search (same host and proxy as the price calls). @returns {Promise<object[]>} the `quotes` array */
export async function searchYahoo(query, { signal, fetchImpl = (...a) => platform.http.fetch(...a) } = {}) {
  const url = platform.http.url('yahoo', `/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&newsCount=0`)
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'Mozilla/5.0 (JARVIS)' }, signal })
  if (!res.ok) throw new Error(`yahoo search: HTTP ${res.status}`)
  return (await res.json())?.quotes ?? []
}

const SECURITY = /^(?:EQUITY|ETF|MUTUALFUND)$/i
const PER_QUERY = 5 // listings checked per search phrase
const TRUST = { file: 3, dictionary: 2, search: 1 } // the file's own symbol and the curated dictionary outrank a search hit

/**
 * @param {{ name: string, currency?: string, symbol?: string }} query  name + trading currency from the file; symbol = a ticker the file gave
 * @param {{ signal?: AbortSignal, fetchImpl?: Function, search?: Function, meta?: Function }} [opts]  search / meta are injectable for tests
 * @returns {Promise<
 *   { status: 'resolved', ticker: string, via: 'file' | 'dictionary' | 'search', name: string, type: string, assetClass: string | null, currency: string, note?: string }
 * | { status: 'unresolved', reason: string }
 * | { status: 'error', reason: string }>}  error = Yahoo could not be reached: nothing is concluded, and nothing is remembered
 */
export async function resolveInstrument({ name, currency = null, symbol = null } = {}, opts = {}) {
  const fileName = fixMojibake(String(name ?? '')).trim()
  if (!fileName && !symbol) return { status: 'unresolved', reason: 'the file gives no name or symbol' }
  const key = `${fold(fileName)}|${currency ?? ''}|${symbol ?? ''}`
  if (cache.has(key)) return cache.get(key)
  const { signal, fetchImpl } = opts
  const search = opts.search ?? searchYahoo
  const getMeta = opts.meta ?? fetchMeta

  const judged = new Map() // ticker -> { ticker, via, meta?, verdict?, rejected?, order }
  const judge = async (ticker, via, extraNames = []) => {
    if (judged.has(ticker)) return
    const order = judged.size
    const meta = await getMeta(ticker, { signal, fetchImpl })
    if (!meta) return void judged.set(ticker, { ticker, via, order, rejected: 'Yahoo has no price for it' })
    if (meta.type && !SECURITY.test(meta.type)) return void judged.set(ticker, { ticker, via, order, rejected: `it is a ${meta.type.toLowerCase()}, not a stock, ETF or fund` })
    const verdict = assessMatch(fileName, { names: [meta.longName, meta.shortName, ...extraNames], symbol: ticker }, { curated: via !== 'search' })
    judged.set(ticker, { ticker, via, meta, verdict, order, rejected: verdict.ok ? null : verdict.reasons.join('; ') })
  }
  const inCurrency = (j) => !currency || j.meta.currency === currency
  const accepted = () => [...judged.values()].filter((j) => !j.rejected)
  const primary = (j) => !j.ticker.includes('.') // a suffix-free symbol is the home listing (CEG, not CEG-USD.SW)
  const best = () => accepted().sort((a, b) => inCurrency(b) - inCurrency(a) || TRUST[b.via] - TRUST[a.via] || b.verdict.score - a.verdict.score || primary(b) - primary(a) || a.order - b.order)[0]

  try {
    const given = cleanTicker(symbol)
    if (given && looksLikeTicker(given)) await judge(given, 'file')
    const known = lookupName(fileName)
    if (known) await judge(known, 'dictionary')
    // At least the first two phrases are always tried: the exact file name can rank a secondary listing first ("constellation energy a" -> the Swiss
    // line, "constellation energy" -> NYSE). After that, stop as soon as a home listing in the file's currency is settled.
    const phrases = queryVariants(fileName)
    for (const [i, phrase] of phrases.entries()) {
      const b = best()
      if (b && inCurrency(b) && (b.via !== 'search' || (i >= 2 && primary(b)))) break // a trusted ticker in the file's currency needs no search at all
      const hits = (await search(phrase, { signal, fetchImpl })).filter((r) => r?.symbol && SECURITY.test(r.quoteType)).slice(0, PER_QUERY)
      for (const r of hits) await judge(r.symbol, 'search', [r.longname, r.shortname])
    }
  } catch (e) {
    if (signal?.aborted) throw e
    return { status: 'error', reason: 'Yahoo could not be reached' }
  }

  const pick = best()
  let result
  if (!pick) {
    const closest = [...judged.values()].filter((j) => j.verdict).sort((a, b) => b.verdict.score - a.verdict.score)[0]
    result = { status: 'unresolved', reason: closest ? `no listing could be shown to be this instrument (closest, ${closest.ticker}: ${closest.rejected})` : `no listing found for "${fileName}"` }
  } else {
    // The file names a share class the source cannot confirm, and several listings of the same issuer trade in the same currency
    // (GOOG / GOOGL): choosing one would be a guess.
    const wantsClass = describeName(fileName).shareClass
    const twins = wantsClass && pick.via === 'search' && !pick.verdict.classMatched ? accepted().filter((j) => j.via === 'search' && inCurrency(j) === inCurrency(pick) && !j.verdict.classMatched && j.meta.longName === pick.meta.longName) : []
    // Secondary venues of one security (CEG on NASDAQ, a .SW line in Zurich) are not classes: only rival HOME listings are (GOOG / GOOGL).
    const rivals = twins.filter(primary).length ? twins.filter(primary) : twins
    if (rivals.length > 1) result = { status: 'unresolved', reason: `share class ${wantsClass.toUpperCase()} cannot be told apart: ${rivals.map((j) => j.ticker).join(' / ')} are the same issuer` }
    else {
      const m = pick.meta
      result = { status: 'resolved', ticker: pick.ticker, via: pick.via, name: m.longName ?? m.shortName ?? pick.ticker, type: m.type, assetClass: classOfType(m.type), currency: m.currency, ...(currency && m.currency !== currency ? { note: `Yahoo prices it in ${m.currency}; the file says ${currency}` } : {}) }
    }
  }
  cache.set(key, result)
  return result
}

/** Resolves several instruments (3 at a time). @param {{ key?: string, name: string, currency?: string, symbol?: string }[]} items @returns {Promise<Map<string, object>>} key (default: name) -> result */
export async function resolveMany(items, opts = {}) {
  const out = new Map()
  const results = await pool(items, (it) => resolveInstrument(it, opts), 3)
  results.forEach((r, i) => out.set(items[i].key ?? items[i].name, r instanceof Error ? { status: 'error', reason: r.message } : r))
  return out
}
