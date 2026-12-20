import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRequests, fetchMarketData } from './index.js'

const holdings = [
  { id: '1', providerId: 'NVDA', currency: 'USD', quantity: 1, source: 'yahoo' },
  { id: '2', providerId: 'NVDA', currency: 'USD', quantity: 2, source: 'yahoo' }, // duplicate ticker
  { id: '3', providerId: 'bitcoin', currency: 'DKK', quantity: 1, source: 'coingecko' },
  { id: '4', providerId: 'FUND', currency: 'DKK', quantity: 1, source: 'manual', manualPrice: 10 },
]

const yahooOk = { ok: true, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 150, previousClose: 140, currency: 'USD' } }] } }) }

afterEach(() => vi.unstubAllGlobals())

describe('buildRequests', () => {
  it('dedupes tickers and skips manual holdings', () => {
    expect(buildRequests(holdings).map((r) => r.key)).toEqual(['yahoo:NVDA', 'coingecko:bitcoin:DKK'])
  })
})

describe('fetchMarketData', () => {
  it('is idle and makes no network calls when nothing needs pricing', async () => {
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    const r = await fetchMarketData([])
    expect(spy).not.toHaveBeenCalled()
    expect(r.status).toBe('idle')
    expect(r.quotes).toEqual({})
  })

  it('never invents prices when every provider fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const r = await fetchMarketData(holdings)
    expect(r.status).toBe('error')
    expect(r.quotes).toEqual({})
    expect(r.fx.source).toBe('fallback')
    expect(r.errors.length).toBeGreaterThan(0)
  })

  it('reuses the last good quote as stale when a provider fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const previous = { 'yahoo:NVDA': { price: 100, prevClose: 99, currency: 'USD', live: true } }
    const r = await fetchMarketData(holdings, { previous })
    expect(r.quotes['yahoo:NVDA']).toMatchObject({ price: 100, live: false, stale: true })
    expect(r.status).toBe('error') // nothing fresh
  })

  it('reports partial when only some symbols resolve', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.includes('yahoo') ? yahooOk : { ok: false, status: 429 })))
    const r = await fetchMarketData(holdings)
    expect(r.status).toBe('partial')
    expect(r.quotes['yahoo:NVDA']).toMatchObject({ price: 150, live: true })
    expect(r.quotes['coingecko:bitcoin:DKK']).toBeUndefined()
  })
})
