import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchResilient, pool } from '../../lib/http.js'
import { CURRENCIES } from '../../config/currencies.js'
import { fetchMarketData } from './index.js'
import { clearFxCache, fetchFxRates } from './fx.js'
import { fetchYahoo, quoteFromMeta, seriesFromResult } from './yahoo.js'
import { prevCloseFrom } from './coingecko.js'

const res = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const yahooBody = (meta) => ({ chart: { result: [{ meta }] } })

beforeEach(() => clearFxCache())
afterEach(() => vi.unstubAllGlobals())

describe('fetchResilient', () => {
  it('retries once on a transient status and returns the good answer', async () => {
    const f = vi.fn().mockResolvedValueOnce(res(503)).mockResolvedValueOnce(res(200, { ok: 1 }))
    const r = await fetchResilient(f, 'u', { backoffMs: 1 })
    expect(r.status).toBe(200)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('does not retry a definite answer (404, 401) and hands back the final bad status when retries run out', async () => {
    const f404 = vi.fn().mockResolvedValue(res(404))
    expect((await fetchResilient(f404, 'u', { backoffMs: 1 })).status).toBe(404)
    expect(f404).toHaveBeenCalledTimes(1)
    const f429 = vi.fn().mockResolvedValue(res(429))
    expect((await fetchResilient(f429, 'u', { backoffMs: 1 })).status).toBe(429)
    expect(f429).toHaveBeenCalledTimes(2)
  })

  it('retries a network error, then reports it', async () => {
    const f = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(fetchResilient(f, 'u', { backoffMs: 1 })).rejects.toThrow('offline')
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('times out a request that never answers, instead of hanging the whole refresh', async () => {
    const hang = vi.fn((_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))))
    await expect(fetchResilient(hang, 'u', { timeoutMs: 20, retries: 0 })).rejects.toThrow(/timed out/)
  })

  it('lets the caller cancel: an abort is an AbortError and is never retried', async () => {
    const ctrl = new AbortController()
    const f = vi.fn((_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('x', 'AbortError')))))
    const p = fetchResilient(f, 'u', { signal: ctrl.signal, timeoutMs: 5000 })
    ctrl.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('pool', () => {
  it('never runs more than `limit` at once, keeps order, and returns a failure as an Error without stopping the rest', async () => {
    let running = 0
    let peak = 0
    const out = await pool([1, 2, 3, 4, 5, 6, 7], async (n) => {
      running++
      peak = Math.max(peak, running)
      await new Promise((r) => setTimeout(r, 5))
      running--
      if (n === 4) throw new Error('boom')
      return n * 10
    }, 3)
    expect(peak).toBeLessThanOrEqual(3)
    expect(out.map((v) => (v instanceof Error ? 'err' : v))).toEqual([10, 20, 30, 'err', 50, 60, 70])
  })
})

describe('Yahoo quotes: price scaling', () => {
  it('converts pence / cents / agorot to the main currency unit - for the price AND the previous close', () => {
    expect(quoteFromMeta({ regularMarketPrice: 4200, chartPreviousClose: 4000, currency: 'GBp' }, 'AZN.L')).toMatchObject({ price: 42, prevClose: 40, currency: 'GBP' })
    expect(quoteFromMeta({ regularMarketPrice: 6500, chartPreviousClose: 6400, currency: 'ZAc' }, 'NPN.JO')).toMatchObject({ price: 65, prevClose: 64, currency: 'ZAR' })
    expect(quoteFromMeta({ regularMarketPrice: 3000, previousClose: 2900, currency: 'ILA' }, 'TEVA.TA')).toMatchObject({ price: 30, prevClose: 29, currency: 'ILS' })
    expect(quoteFromMeta({ regularMarketPrice: 200, chartPreviousClose: 190, currency: 'USD' }, 'AAPL')).toMatchObject({ price: 200, prevClose: 190, currency: 'USD' })
  })

  it('an invalid previous close means "no day change", never a wrong one; a missing currency falls back to the holding\'s', () => {
    const q = quoteFromMeta({ regularMarketPrice: 50, chartPreviousClose: 0 }, 'X', 'EUR')
    expect(q).toMatchObject({ prevClose: 50, currency: 'EUR' })
  })

  it.each([[undefined], [0], [NaN], [-3]])('rejects an unusable price (%s)', (price) => {
    expect(() => quoteFromMeta({ regularMarketPrice: price }, 'X')).toThrow(/no price/)
  })

  it('fetchYahoo keeps going when some tickers fail, and reports which', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.includes('BAD') ? res(404) : res(200, yahooBody({ regularMarketPrice: 10, chartPreviousClose: 9, currency: 'USD' })))))
    const { quotes, errors } = await fetchYahoo([{ key: 'a', providerId: 'GOOD' }, { key: 'b', providerId: 'BAD' }])
    expect(Object.keys(quotes)).toEqual(['a'])
    expect(errors).toEqual(['yahoo BAD: HTTP 404'])
  })
})

describe('CoinGecko', () => {
  it('derives the previous price from the 24 h change, and ignores a nonsense change', () => {
    expect(prevCloseFrom(110, 10)).toBeCloseTo(100)
    expect(prevCloseFrom(50, -100)).toBe(50)
    expect(prevCloseFrom(50, undefined)).toBe(50)
    expect(prevCloseFrom(50, NaN)).toBe(50)
  })
})

describe('FX', () => {
  const rates = { date: '2026-09-18', rates: { USD: 0.9, EUR: 0.8 } }

  it('asks for every supported currency in ONE request, so a quote in a currency you do not hold can still be converted', async () => {
    const f = vi.fn(async () => res(200, rates))
    const fx = await fetchFxRates('GBP', undefined, { fetchImpl: f })
    expect(f).toHaveBeenCalledTimes(1)
    const symbols = new URL(f.mock.calls[0][0]).searchParams.get('symbols').split(',')
    expect(symbols.sort()).toEqual(CURRENCIES.filter((c) => c !== 'GBP').sort())
    expect(fx).toMatchObject({ base: 'GBP', source: 'live' })
    expect(fx.toBase.GBP).toBe(1)
    expect(fx.toBase.USD).toBeCloseTo(1 / 0.9) // API: 1 GBP = 0.9 USD  =>  1 USD = 1.11 GBP
  })

  it('caches for a while (a daily rate is not refetched on every price poll) and is per base currency', async () => {
    const f = vi.fn(async () => res(200, rates))
    let t = 1_000_000
    await fetchFxRates('GBP', undefined, { fetchImpl: f, now: () => t })
    await fetchFxRates('GBP', undefined, { fetchImpl: f, now: () => (t += 10 * 60_000) })
    expect(f).toHaveBeenCalledTimes(1)
    await fetchFxRates('EUR', undefined, { fetchImpl: f, now: () => t })
    expect(f).toHaveBeenCalledTimes(2)
    await fetchFxRates('GBP', undefined, { fetchImpl: f, now: () => (t += 40 * 60_000) }) // expired
    expect(f).toHaveBeenCalledTimes(3)
  })

  it('keeps the last REAL rates (flagged stale) when the service fails, instead of dropping to approximations', async () => {
    let t = 0
    await fetchFxRates('GBP', undefined, { fetchImpl: async () => res(200, rates), now: () => t })
    t = 2 * 3_600_000
    const fx = await fetchFxRates('GBP', undefined, { fetchImpl: async () => res(500), now: () => t })
    expect(fx).toMatchObject({ source: 'live', stale: true })
    expect(fx.toBase.USD).toBeCloseTo(1 / 0.9)
  })

  it('throws with nothing cached (the caller then uses the flagged approximate table), and on an empty answer', async () => {
    await expect(fetchFxRates('GBP', undefined, { fetchImpl: async () => res(500) })).rejects.toThrow()
    await expect(fetchFxRates('GBP', undefined, { fetchImpl: async () => res(200, { date: 'x', rates: {} }) })).rejects.toThrow(/empty/)
  })

  it('retries with only the currencies you need when the full list is rejected (4xx)', async () => {
    const f = vi.fn(async (url) => (new URL(url).searchParams.get('symbols').split(',').length > 3 ? res(422) : res(200, rates)))
    const fx = await fetchFxRates('GBP', undefined, { needed: ['USD', 'EUR'], fetchImpl: f })
    expect(f).toHaveBeenCalledTimes(2)
    expect(Object.keys(fx.toBase).sort()).toEqual(['EUR', 'GBP', 'USD'])
  })
})

describe('fetchMarketData: currency alignment', () => {
  const holding = { id: '1', providerId: 'SAP.DE', currency: 'USD', quantity: 1, source: 'yahoo' } // held as USD, but quoted in EUR

  it('converts quotes that arrive in a currency the holding does not declare (a dual listing)', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (url.includes('frankfurter')) return res(200, { date: '2026-09-18', rates: { EUR: 0.9, USD: 1.1 } })
      return res(200, yahooBody({ regularMarketPrice: 100, chartPreviousClose: 98, currency: 'EUR' }))
    }))
    const r = await fetchMarketData([holding], { base: 'GBP' })
    expect(r.quotes['yahoo:SAP.DE'].currency).toBe('EUR')
    expect(r.fx.toBase.EUR).toBeGreaterThan(0) // EUR rate present although no holding is in EUR
    expect(r.errors).toEqual([])
  })

  it('says so when a quote arrives in a currency it cannot convert, instead of silently leaving it unpriced', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.includes('frankfurter') ? res(200, { date: 'd', rates: { USD: 1.1 } }) : res(200, yahooBody({ regularMarketPrice: 5, chartPreviousClose: 5, currency: 'KWD' })))))
    const r = await fetchMarketData([holding], { base: 'GBP' })
    expect(r.errors.join()).toMatch(/no FX rate for KWD/)
  })

  it('makes no FX request when everything is already in the base currency and nothing needs live pricing', async () => {
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    await fetchMarketData([{ id: 'm', providerId: 'FUND', currency: 'GBP', quantity: 1, source: 'manual', manualPrice: 3 }], { base: 'GBP' })
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('Yahoo quotes: day change on futures and closed markets (seen live)', () => {
  it('a futures quote whose previous-close fields just echo the price gets its previous close from the reported day change', () => {
    // real response shape for WTI on a weekend: previousClose === chartPreviousClose === price, regularMarketChangePercent = -1.183
    const q = quoteFromMeta({ regularMarketPrice: 96.08, previousClose: 96.08, chartPreviousClose: 96.08, regularMarketChangePercent: -1.183, currency: 'USD' }, 'CL=F')
    expect(q.prevClose).toBeCloseTo(96.08 / (1 - 0.01183), 6)
    expect(q.price / q.prevClose - 1).toBeCloseTo(-0.01183, 5)
  })

  it('an equity whose previous close agrees with the reported change keeps the provider\'s exact figure', () => {
    const q = quoteFromMeta({ regularMarketPrice: 336.13, previousClose: 337, chartPreviousClose: 337, regularMarketChangePercent: -0.258, currency: 'USD' }, 'AAPL')
    expect(q.prevClose).toBe(337)
  })

  it('derives the previous close when the fields are missing, and stays "no change" when nothing at all is reported', () => {
    expect(quoteFromMeta({ regularMarketPrice: 110, regularMarketChangePercent: 10 }, 'X', 'USD').prevClose).toBeCloseTo(100)
    expect(quoteFromMeta({ regularMarketPrice: 110 }, 'X', 'USD').prevClose).toBe(110)
    expect(quoteFromMeta({ regularMarketPrice: 50, regularMarketChangePercent: -100 }, 'X', 'USD').prevClose).toBe(50) // nonsense change ignored
  })

  it('applies the day change BEFORE scaling sub-units, so pence and cents stay consistent', () => {
    const q = quoteFromMeta({ regularMarketPrice: 4200, previousClose: 4200, chartPreviousClose: 4200, regularMarketChangePercent: 2, currency: 'GBp' }, 'AZN.L')
    expect(q).toMatchObject({ price: 42, currency: 'GBP' })
    expect(q.prevClose).toBeCloseTo(41.176, 2)
    expect(quoteFromMeta({ regularMarketPrice: 715, chartPreviousClose: 715, regularMarketChangePercent: -1, currency: 'USX' }, 'ZW=F')).toMatchObject({ price: 7.15, currency: 'USD' })
  })
})

describe('Yahoo series (sparklines)', () => {
  const result = (closes) => ({ indicators: { quote: [{ close: closes }] } })

  it('drops gaps (null closes), scales sub-units like the price, and thins long series', () => {
    expect(seriesFromResult(result([10, null, 20, undefined, 30]))).toEqual([10, 20, 30])
    expect(seriesFromResult(result([700, 710]), 100)).toEqual([7, 7.1])
    const long = Array.from({ length: 345 }, (_, i) => 100 + i)
    const out = seriesFromResult(result(long))
    expect(out.length).toBeLessThanOrEqual(48)
    expect(out[0]).toBe(100)
    expect(out.at(-1)).toBe(444) // the latest close is always kept
    expect(out).toEqual([...out].sort((a, b) => a - b)) // still monotonic: thinning does not reorder
  })

  it('is empty (not an error) when Yahoo returns no chart data', () => {
    expect(seriesFromResult({})).toEqual([])
    expect(seriesFromResult(undefined)).toEqual([])
  })

  it('fetchYahoo asks for the 5-day hourly range only when a series is wanted, and returns it with the quote', async () => {
    const f = vi.fn(async () => res(200, { chart: { result: [{ meta: { regularMarketPrice: 10, currency: 'USD', regularMarketChangePercent: 1 }, indicators: { quote: [{ close: [9, 9.5, 10] }] } }] } }))
    vi.stubGlobal('fetch', f)
    const plain = await fetchYahoo([{ key: 'a', providerId: 'X' }])
    expect(f.mock.calls[0][0]).toContain('interval=1d&range=1d')
    expect(plain.quotes.a.series).toBeUndefined()
    const withSeries = await fetchYahoo([{ key: 'a', providerId: 'X' }], undefined, { series: true })
    expect(f.mock.calls[1][0]).toContain('interval=1h&range=5d')
    expect(withSeries.quotes.a.series).toEqual([9, 9.5, 10])
  })
})
