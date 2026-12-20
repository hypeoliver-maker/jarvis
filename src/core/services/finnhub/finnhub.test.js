import { describe, expect, it, vi } from 'vitest'
import { platform } from '../../../platform/index.js'
import { createFinnhub } from './client.js'
import { createKeyStore } from './keyStore.js'
import { createLimiter } from './limiter.js'
import { toFinnhubSymbol } from './symbols.js'
import { fetchMarketData } from '../prices/index.js'

const KEY = 'abcd1234efgh5678ijkl'
const memStorage = () => {
  const m = new Map()
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers })
const quoteBody = (c, pc = c - 1) => ({ c, d: c - pc, dp: 0, h: c + 1, l: c - 2, o: c, pc, t: 1_790_000_000 })

function setup({ key = KEY, max = 50, fetchImpl } = {}) {
  let t = 1_000_000
  const now = () => t
  const keyStore = createKeyStore({ storage: memStorage() })
  if (key) keyStore.set(key)
  const fetchMock = vi.fn(fetchImpl ?? (async (url) => json(quoteBody(url.includes('MSFT') ? 480 : 200))))
  const client = createFinnhub({ fetchImpl: fetchMock, keyStore, limiter: createLimiter({ max, windowMs: 60_000, now }), now })
  return { client, keyStore, fetchMock, advance: (ms) => (t += ms) }
}
const req = (id) => ({ key: `yahoo:${id}`, providerId: id })

describe('symbol mapping', () => {
  it('serves US listings only', () => {
    expect(toFinnhubSymbol('aapl')).toBe('AAPL')
    expect(toFinnhubSymbol('BRK-B')).toBe('BRK.B')
    for (const s of ['NOVO-B.CO', 'VWCE.DE', '^GSPC', 'BTC-USD', 'ES=F', '', null]) expect(toFinnhubSymbol(s)).toBeNull()
  })
})

describe('key store', () => {
  it('persists a valid key and rejects garbage', () => {
    const storage = memStorage()
    const ks = createKeyStore({ storage })
    expect(() => ks.set('short')).toThrow()
    expect(() => ks.set('has spaces in it 123')).toThrow()
    ks.set(`  ${KEY}  `)
    expect(ks.get()).toBe(KEY)
    expect(createKeyStore({ storage }).get()).toBe(KEY) // survives a "reload"
    ks.clear()
    expect(createKeyStore({ storage }).get()).toBe('')
  })
})

describe('fetchQuotes', () => {
  it('sends the key in the X-Finnhub-Token header, never in the URL', async () => {
    const { client, fetchMock } = setup()
    const r = await client.fetchQuotes([req('AAPL')])
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(platform.http.url('finnhub', '/quote?symbol=AAPL'))
    expect(url).not.toContain(KEY)
    expect(init.headers['X-Finnhub-Token']).toBe(KEY)
    expect(r.quotes['yahoo:AAPL']).toMatchObject({ price: 200, prevClose: 199, currency: 'USD', provider: 'finnhub', live: true })
  })

  it('makes no calls without a key and hands everything back', async () => {
    const { client, fetchMock } = setup({ key: '' })
    const r = await client.fetchQuotes([req('AAPL')])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(r.status).toBe('nokey')
    expect(r.skipped).toEqual(['yahoo:AAPL'])
  })

  it('skips non-US tickers without spending a call', async () => {
    const { client, fetchMock } = setup()
    const r = await client.fetchQuotes([req('NOVO-B.CO'), req('AAPL')])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(r.skipped).toEqual(['yahoo:NOVO-B.CO'])
  })

  it('caches: a repeat refresh inside the TTL costs 0 calls, after it costs 1', async () => {
    const { client, fetchMock, advance } = setup()
    await client.fetchQuotes([req('AAPL')])
    const again = await client.fetchQuotes([req('AAPL')])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(again.cached).toBe(1)
    advance(16_000)
    await client.fetchQuotes([req('AAPL')])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('never exceeds the per-minute cap and refills as the window slides', async () => {
    const { client, fetchMock, advance } = setup({ max: 3 })
    const many = ['A', 'B', 'C', 'D', 'E'].map(req)
    const r = await client.fetchQuotes(many)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(r.skipped).toHaveLength(2) // fall back to Yahoo, no waiting
    expect(r.status).toBe('budget')
    advance(61_000)
    await client.fetchQuotes(['D', 'E'].map(req))
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('401 marks the key invalid and stops calling until the key changes', async () => {
    const { client, keyStore, fetchMock } = setup({ fetchImpl: async () => json({ error: 'Invalid API key.' }, 401) })
    const r = await client.fetchQuotes([req('AAPL'), req('MSFT'), req('TSLA')])
    expect(r.status).toBe('invalid')
    expect(client.getState().status).toBe('invalid')
    const callsAfterFirst = fetchMock.mock.calls.length
    await client.fetchQuotes([req('AAPL')])
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst) // no more calls with a rejected key
    keyStore.set('zzzz9999yyyy8888xxxx')
    expect(client.getState().status).toBe('ok') // new key -> try again
  })

  it('429 starts a cooldown (honouring Retry-After) during which nothing is sent', async () => {
    const { client, fetchMock, advance } = setup({ fetchImpl: async () => json({ error: 'API limit reached.' }, 429, { 'retry-after': '30' }) })
    await client.fetchQuotes([req('AAPL')])
    expect(client.getState().status).toBe('cooldown')
    const n = fetchMock.mock.calls.length
    const r = await client.fetchQuotes([req('AAPL')])
    expect(fetchMock.mock.calls.length).toBe(n)
    expect(r.skipped).toEqual(['yahoo:AAPL'])
    advance(31_000)
    expect(client.getState().status).toBe('ok') // the cooldown expires by the clock
  })

  it('403 and all-zero quotes mark a symbol unsupported so it is never asked again', async () => {
    const { client, fetchMock } = setup({
      fetchImpl: async (url) => (url.includes('BAD') ? json({ error: "You don't have access to this resource." }, 403) : url.includes('ZERO') ? json({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 }) : json(quoteBody(10))),
    })
    const first = await client.fetchQuotes([req('BAD'), req('ZERO'), req('OK')])
    expect(Object.keys(first.quotes)).toEqual(['yahoo:OK'])
    expect(first.skipped.sort()).toEqual(['yahoo:BAD', 'yahoo:ZERO'])
    expect(client.getState().status).toBe('ok') // not a key problem
    await client.fetchQuotes([req('BAD'), req('ZERO')])
    expect(fetchMock).toHaveBeenCalledTimes(3) // no new calls
  })

  it('network errors are reported, not thrown, and skipped symbols are returned', async () => {
    const { client } = setup({ fetchImpl: async () => { throw new TypeError('Failed to fetch') } })
    const r = await client.fetchQuotes([req('AAPL')])
    expect(r.skipped).toEqual(['yahoo:AAPL'])
    expect(r.errors[0]).toMatch(/Failed to fetch/)
    expect(client.getState().status).toBe('ok')
  })
})

describe('testKey', () => {
  it('maps outcomes to plain messages without touching the stored key', async () => {
    const good = setup({ key: '' })
    expect(await good.client.testKey(KEY)).toMatchObject({ ok: true })
    const bad = setup({ key: '', fetchImpl: async () => json({ error: 'Invalid API key.' }, 401) })
    expect(await bad.client.testKey(KEY)).toMatchObject({ ok: false, kind: 'auth' })
    expect(bad.keyStore.get()).toBe('')
    expect(await good.client.testKey('nope')).toMatchObject({ ok: false, kind: 'format' })
    const limited = setup({ key: '', fetchImpl: async () => json({}, 429) })
    expect(await limited.client.testKey(KEY)).toMatchObject({ ok: true, kind: 'rate' })
  })
})

describe('price orchestration', () => {
  const holdings = [
    { id: '1', providerId: 'AAPL', currency: 'USD', quantity: 1, source: 'yahoo' },
    { id: '2', providerId: 'NOVO-B.CO', currency: 'DKK', quantity: 1, source: 'yahoo' },
  ]
  const yahooOk = { ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 300, previousClose: 290, currency: 'DKK' } }] } }) }

  it('prefers Finnhub for US tickers and asks Yahoo only for the rest', async () => {
    const stub = { fetchQuotes: vi.fn(async () => ({ quotes: { 'yahoo:AAPL': { price: 200, prevClose: 198, currency: 'USD', provider: 'finnhub', live: true } }, skipped: ['yahoo:NOVO-B.CO'], errors: [], calls: 1, cached: 0, status: 'ok' })) }
    const fetchSpy = vi.fn(async (url) => (url.includes('yahoo') ? yahooOk : { ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchSpy)
    const r = await fetchMarketData(holdings, { finnhubClient: stub })
    const yahooCalls = fetchSpy.mock.calls.map((c) => c[0]).filter((u) => u.includes('yahoo'))
    expect(yahooCalls).toHaveLength(1)
    expect(yahooCalls[0]).toContain('NOVO-B.CO')
    expect(r.quotes['yahoo:AAPL'].provider).toBe('finnhub')
    expect(r.quotes['yahoo:NOVO-B.CO'].provider).toBe('yahoo')
    expect(r.status).toBe('live')
    expect(r.finnhub).toMatchObject({ status: 'ok', calls: 1, served: 1 })
    vi.unstubAllGlobals()
  })

  it('falls back to Yahoo for everything when Finnhub is unavailable', async () => {
    const stub = { fetchQuotes: async () => ({ quotes: {}, skipped: ['yahoo:AAPL', 'yahoo:NOVO-B.CO'], errors: [], calls: 0, cached: 0, status: 'cooldown' }) }
    const fetchSpy = vi.fn(async (url) => (url.includes('yahoo') ? yahooOk : { ok: false, status: 500 }))
    vi.stubGlobal('fetch', fetchSpy)
    const r = await fetchMarketData(holdings, { finnhubClient: stub })
    expect(fetchSpy.mock.calls.filter((c) => c[0].includes('yahoo'))).toHaveLength(2)
    expect(r.quotes['yahoo:AAPL'].provider).toBe('yahoo')
    expect(r.finnhub.status).toBe('cooldown')
    vi.unstubAllGlobals()
  })
})
