// Equities / ETFs via Yahoo Finance's unofficial chart endpoint, reached through the Vite proxy
// (see vite.config.js). No API key. Unofficial => may break or rate-limit; callers must fall back.

import { platform } from '../../../platform/index.js'
import { fetchResilient, pool } from '../../lib/http.js'

const CONCURRENCY = 6 // parallel requests: enough for speed, few enough not to trip Yahoo's rate limit
// `series` = also ask for 5 days of hourly closes (for sparklines). A 1-day range returns NO series while a market is closed
// (weekends, futures overnight); 5 days always has data. The price and day change come from `meta` either way.
const chartUrl = (providerId, series) => platform.http.url('yahoo', `/v8/finance/chart/${encodeURIComponent(providerId)}?${series ? 'interval=1h&range=5d' : 'interval=1d&range=1d'}`)
const MAX_SERIES = 48

// Some exchanges quote in a fraction of the currency (London in pence, Johannesburg in cents, Tel Aviv in agorot, US grain/softs futures in cents).
// Left as-is, a 4,200 pence share would be valued at 4,200 pounds - so scale to the main unit here, once.
const MINOR_UNITS = { GBp: ['GBP', 100], GBX: ['GBP', 100], ZAc: ['ZAR', 100], ZAC: ['ZAR', 100], ILA: ['ILS', 100], USX: ['USD', 100], USd: ['USD', 100] }

const positive = (n) => Number.isFinite(n) && n > 0

/** Yahoo chart `meta` -> a normalised quote, or throws. Exported for tests. */
export function quoteFromMeta(meta, providerId, fallbackCurrency) {
  let price = meta?.regularMarketPrice
  if (!positive(price)) throw new Error(`yahoo ${providerId}: no price`)
  // Yesterday's close. chartPreviousClose is right for a 1-day equity chart, but futures (and long ranges) echo the last price or an older
  // close - so when Yahoo's own reported day change contradicts it, trust the reported change: it agrees with the close for equities
  // and is the only correct figure for futures. Missing everywhere = "no day change", never a wrong one.
  let prevClose = [meta.chartPreviousClose, meta.previousClose].find(positive) ?? price
  const pct = meta.regularMarketChangePercent
  if (Number.isFinite(pct) && pct > -100) {
    const implied = price / (1 + pct / 100)
    if (!positive(prevClose) || Math.abs(prevClose / implied - 1) > 0.002) prevClose = implied
  }
  let currency = meta.currency || fallbackCurrency
  const minor = MINOR_UNITS[currency]
  if (minor) {
    currency = minor[0]
    price /= minor[1]
    prevClose /= minor[1]
  }
  const asOf = Number.isFinite(meta.regularMarketTime) ? meta.regularMarketTime * 1000 : Date.now()
  // longName / type let the app check that the ticker is still the instrument the file described (core/lib/repair.js).
  return { price, prevClose, currency, name: meta.shortName ?? meta.longName ?? providerId, longName: meta.longName ?? null, type: meta.instrumentType ?? null, asOf, provider: 'yahoo', live: true }
}

/**
 * What Yahoo says a ticker IS, for identity checks (core/services/prices/resolve.js).
 * @returns {Promise<{ ticker, price, currency, longName, shortName, type, exchange } | null>}  null = Yahoo does not know it / has no price;
 *          throws when Yahoo cannot be reached (so "unknown" is never confused with "offline")
 */
export async function fetchMeta(ticker, { signal, fetchImpl = (...a) => platform.http.fetch(...a) } = {}) {
  const res = await fetchImpl(chartUrl(ticker, false), { headers: { 'User-Agent': 'Mozilla/5.0 (JARVIS)' }, signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`yahoo ${ticker}: HTTP ${res.status}`)
  const meta = (await res.json())?.chart?.result?.[0]?.meta
  if (!positive(meta?.regularMarketPrice)) return null
  return {
    ticker,
    price: meta.regularMarketPrice,
    currency: MINOR_UNITS[meta.currency]?.[0] ?? meta.currency,
    longName: meta.longName ?? null,
    shortName: meta.shortName ?? null,
    type: meta.instrumentType ?? null,
    exchange: meta.fullExchangeName ?? meta.exchangeName ?? null,
  }
}

/** The closes from a chart result, scaled like the price, thinned to at most MAX_SERIES points. */
export function seriesFromResult(result, scale = 1) {
  const closes = (result?.indicators?.quote?.[0]?.close ?? []).filter(positive).map((c) => c / scale)
  if (closes.length <= MAX_SERIES) return closes
  const step = closes.length / MAX_SERIES
  return Array.from({ length: MAX_SERIES - 1 }, (_, i) => closes[Math.floor(i * step)]).concat(closes[closes.length - 1])
}

async function fetchOne({ providerId, currency }, signal, series) {
  const res = await fetchResilient((...a) => platform.http.fetch(...a), chartUrl(providerId, series), { signal })
  if (!res.ok) throw new Error(`yahoo ${providerId}: HTTP ${res.status}`)
  let json
  try {
    json = await res.json()
  } catch {
    throw new Error(`yahoo ${providerId}: invalid response`)
  }
  const result = json?.chart?.result?.[0]
  const quote = quoteFromMeta(result?.meta, providerId, currency)
  if (series) quote.series = seriesFromResult(result, MINOR_UNITS[result?.meta?.currency]?.[1] ?? 1)
  return quote
}

/**
 * @param requests {key, providerId, currency?}[]
 * @param opts.series also return each quote's last 5 days of hourly closes as `series` (one request per symbol either way)
 * @returns {{quotes: Record<string, Quote>, errors: string[]}}
 */
export async function fetchYahoo(requests, signal, { series = false } = {}) {
  const quotes = {}
  const errors = []
  const results = await pool(requests, (r) => fetchOne(r, signal, series), CONCURRENCY)
  results.forEach((r, i) => {
    if (r instanceof Error) {
      if (r.name !== 'AbortError') errors.push(r.message.startsWith('yahoo') ? r.message : `yahoo ${requests[i].providerId}: ${r.message}`)
    } else quotes[requests[i].key] = r
  })
  return { quotes, errors }
}
