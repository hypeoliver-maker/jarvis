import { classOfType } from '../lib/instrument.js'
import { MAX_BYTES, parsePortfolioCsv } from '../lib/portfolioCsv.js'
import { normName } from '../lib/tickers.js'
import { resolveMany } from '../services/prices/resolve.js'
import { decodeCsv } from './decode.js'
import { verifyYahooTickers } from './verify.js'

/**
 * The whole import pipeline, runtime-neutral: bytes (or pasted text) in, a sanitized result out.
 * Used by the in-app import wizard, the dev data/ folder import and the CLI - one code path, one privacy model.
 *
 * @param {object} input
 * @param {Uint8Array|ArrayBuffer} [input.bytes] raw file contents (any supported encoding)
 * @param {string} [input.text] already-decoded text (pasted data)
 * @param {{id: string, name: string, kind?: string}} input.portfolio  the destination account
 * @param {string} input.baseCurrency  the user's base currency (assumed for value columns that name no currency)
 * @param {'auto'|'snapshot'} [input.mode]
 * @param {boolean} [input.verify] check the file's tickers against Yahoo and identify the instruments that have none; what cannot be
 *        shown to be the instrument the file describes keeps the file's value and is marked unresolved (never a similar instrument)
 */
export async function runImport({ bytes, text, portfolio, baseCurrency = 'USD', mode = 'auto', now = Date.now(), verify = true, fetchImpl, urlFor } = {}) {
  if (!portfolio?.id) return { ok: false, error: 'No destination portfolio given.' }

  if (text == null) {
    if (!bytes || !bytes.byteLength) return { ok: false, error: 'The file is empty.' }
    if (bytes.byteLength > MAX_BYTES) return { ok: false, error: 'The file is larger than 2 MB - is it really a portfolio export?' }
  }
  const decoded = text ?? decodeCsv(bytes)

  const options = { mode, now, baseCurrency, defaultClass: portfolio.kind === 'crypto' ? 'crypto' : null }
  const result = parsePortfolioCsv(decoded, options)
  const done = (r) => ({ ...r, portfolioId: portfolio.id, portfolioName: portfolio.name })
  if (!(verify && result.ok && mode === 'auto')) return done(result)

  // 1. The tickers the file gave: does Yahoo price them, and what kind of instrument does Yahoo say they are?
  const live = [...new Set(result.rows.filter((r) => r.treatment === 'live' && r.source === 'yahoo').map((r) => r.providerId))]
  const first = live.length ? await verifyYahooTickers(live, { fetchImpl, urlFor }) : { missing: [], failed: 0, types: {} }
  const classHints = Object.fromEntries(Object.entries(first.types).map(([ticker, type]) => [ticker, classOfType(type)]).filter(([, cls]) => cls))

  // 2. Names with no live ticker (no symbol in the file, or one Yahoo does not know): identify each instrument, with evidence.
  const wanting = result.rows.filter((r) => r.source !== 'coingecko' && ((r.treatment === 'snapshot' && !r.ticker) || first.missing.includes(r.providerId)))
  const found = wanting.length ? await resolveMany(wanting.map((r) => ({ key: normName(r.name), name: r.name, currency: r.currency })), { fetchImpl }) : new Map()

  const tickerHints = {}
  const unresolved = {}
  const notes = []
  let offline = 0
  for (const [key, r] of found) {
    if (r.status === 'resolved') {
      tickerHints[key] = r.ticker
      if (r.assetClass) classHints[key] = r.assetClass
      if (r.note) notes.push(`${r.ticker}: ${r.note}.`)
    } else if (r.status === 'unresolved') unresolved[key] = r.reason
    else offline++
  }

  const changed = first.missing.length || Object.keys(tickerHints).length || Object.keys(unresolved).length || Object.keys(classHints).length
  const out = changed ? parsePortfolioCsv(decoded, { ...options, tickerHints, classHints, unresolved, snapshotTickers: first.missing }) : result

  const w = out.report.warnings
  if (first.failed || offline) w.push(`${first.failed + offline} instrument${first.failed + offline === 1 ? '' : 's'} could not be checked against Yahoo (offline?) - live prices are unverified.`)
  const matched = Object.keys(tickerHints).length
  if (matched) w.push(`${matched} instrument${matched === 1 ? '' : 's'} without a usable ticker ${matched === 1 ? 'was' : 'were'} identified by name and checked against Yahoo (currency, share class, Acc / UCITS) - check ${matched === 1 ? 'it' : 'them'} in the preview.`)
  w.push(...notes)
  const unmatched = Object.keys(unresolved).length
  if (unmatched) w.push(`${unmatched} instrument${unmatched === 1 ? '' : 's'} could not be matched to live data and ${unmatched === 1 ? 'keeps' : 'keep'} the file's value, marked UNRESOLVED (see the notes on the row).`)
  return done(out)
}
