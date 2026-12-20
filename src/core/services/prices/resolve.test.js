import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeYahoo, META, SEARCH } from '../../../testing/fakeYahoo.js'
import { clearResolveCache, resolveInstrument, resolveMany, searchYahoo } from './resolve.js'

beforeEach(clearResolveCache)
const resolve = (query, fake = fakeYahoo()) => resolveInstrument(query, { fetchImpl: fake })

describe('the three instruments from the bug report', () => {
  it('iShares Core S&P 500 ETF USD Acc (EUR) resolves to the UCITS line that trades in EUR - never to IVV', async () => {
    const fake = fakeYahoo()
    const r = await resolve({ name: 'iShares Core S&P 500 ETF USD Acc', currency: 'EUR' }, fake)
    expect(r).toMatchObject({ status: 'resolved', ticker: 'SXR8.DE', currency: 'EUR', type: 'ETF', assetClass: 'etf' })
    expect(r.note).toBeUndefined()
    expect(fake.calls.chart).toContain('IVV') // it WAS considered, and rejected on the evidence
  })

  it('the same fund in USD is the USD line, still not IVV', async () => {
    expect((await resolve({ name: 'iShares Core S&P 500 ETF USD Acc', currency: 'USD' })).ticker).toBe('CSPX.L')
  })

  it('a US-domiciled fund is only returned when the file does not say Acc / UCITS', async () => {
    expect((await resolve({ name: 'iShares Core S&P 500 ETF', currency: 'USD' })).ticker).toBe('IVV')
  })

  it('A.P. Møller - Mærsk A resolves to the A share, from a name that is spelled wrongly (mojibake, stray "s") and found by no full-name search', async () => {
    const fake = fakeYahoo()
    expect(await resolve({ name: 'A.P.M. - MÃ¦rsks A', currency: 'DKK' }, fake)).toMatchObject({ status: 'resolved', ticker: 'MAERSK-A.CO', currency: 'DKK', assetClass: 'stock' })
    expect(fake.calls.search).toContain('maersk')
  })

  it('...and the B share is only chosen when the file says B; the USD OTC line is never a candidate for a DKK file', async () => {
    expect((await resolve({ name: 'A.P.M. - Mærsks B', currency: 'DKK' })).ticker).toBe('MAERSK-B.CO')
  })

  it('Brightwater Indeks - Alle Markeder A5 resolves to the mutual fund (a MUTUALFUND is a valid instrument), share class A5', async () => {
    expect(await resolve({ name: 'Brightwater Indeks - Alle Markeder A5', currency: 'DKK' })).toMatchObject({ status: 'resolved', ticker: 'BWIAM.ST', type: 'MUTUALFUND', assetClass: 'etf' })
  })
})

describe('unresolved instead of a similar instrument', () => {
  it('when only the wrong share class exists, the answer is "unresolved" with the reason - not the near match', async () => {
    const fake = fakeYahoo({ searches: { ...SEARCH, 'brightwater indeks - alle markeder a5': [], 'brightwater indeks - alle markeder': ['BWIAM.CO', '0P0000BWX5.CO'] } })
    const r = await resolve({ name: 'Brightwater Indeks - Alle Markeder A5', currency: 'DKK' }, fake)
    expect(r.status).toBe('unresolved')
    expect(r.reason).toMatch(/share class A5/)
  })

  it('when the UCITS fund cannot be found, IVV is not substituted', async () => {
    const fake = fakeYahoo({ searches: { ...SEARCH, 'ishares core s&p 500 ucits etf': [] } })
    const r = await resolve({ name: 'iShares Core S&P 500 ETF USD Acc', currency: 'EUR' }, fake)
    expect(r.status).toBe('unresolved')
    expect(r.reason).toMatch(/IVV.*Acc/)
  })

  it('two rival home listings of one issuer (GOOG / GOOGL) with a share class the source cannot confirm: refused, not guessed', async () => {
    const r = await resolve({ name: 'Alphabet C', currency: 'USD' })
    expect(r.status).toBe('unresolved')
    expect(r.reason).toMatch(/share class C cannot be told apart: GOOGL \/ GOOG|GOOG \/ GOOGL/)
  })

  it('a name nothing matches, and one Yahoo has never heard of', async () => {
    expect(await resolve({ name: 'Some Made Up Fund 123', currency: 'DKK' })).toEqual({ status: 'unresolved', reason: 'no listing found for "Some Made Up Fund 123"' })
    expect(await resolve({ name: '', currency: 'DKK' })).toMatchObject({ status: 'unresolved' })
  })

  it('only stocks, ETFs and funds count: a crypto listing with the same name is ignored', async () => {
    const fake = fakeYahoo({ metas: { ...META, 'NVOX-USD': { ...META.NOK, instrumentType: 'CRYPTOCURRENCY', longName: 'Nokia Oyj' } }, searches: { nokiacoin: ['NVOX-USD'] } })
    expect(await resolve({ name: 'Nokiacoin', currency: 'USD' }, fake)).toMatchObject({ status: 'unresolved' })
  })
})

describe('what is preserved', () => {
  it('a home listing beats a secondary line even when the exact file name ranks the secondary one first (Constellation Energy A)', async () => {
    expect(await resolve({ name: 'Constellation Energy A', currency: 'USD' })).toMatchObject({ status: 'resolved', ticker: 'CEG' })
  })

  it('a share class Yahoo does not carry in the name is not needed when there is only one candidate in the currency (Dell C)', async () => {
    expect((await resolve({ name: 'Arista Networks C', currency: 'USD' })).ticker).toBe('ANET')
  })

  it('prefers the listing in the file\'s own currency: Nokia in EUR is Helsinki, in USD the ADR', async () => {
    expect((await resolve({ name: 'Nokia', currency: 'EUR' })).ticker).toBe('NOKIA.HE')
    expect((await resolve({ name: 'Nokia', currency: 'USD' })).ticker).toBe('NOK')
  })

  it('...and says so when only another currency exists', async () => {
    const r = await resolve({ name: 'Nokia', currency: 'DKK' })
    expect(r).toMatchObject({ status: 'resolved', currency: 'USD' })
    expect(r.note).toBe('Yahoo prices it in USD; the file says DKK')
  })

  it('a curated dictionary entry survives a renamed company (Novonesis is still "Novozymes" at Yahoo)', async () => {
    expect(await resolve({ name: 'Novonesis B', currency: 'DKK' })).toMatchObject({ ticker: 'NSIS-B.CO', via: 'dictionary' })
  })

  it('a ticker the file itself gave (in a broker format) is used without any search', async () => {
    const fake = fakeYahoo()
    expect(await resolve({ name: 'Nebius', symbol: 'NBIS US', currency: 'USD' }, fake)).toMatchObject({ ticker: 'NBIS', via: 'file' })
    expect(fake.calls.search).toEqual([])
  })

  it('the file\'s own symbol is still checked: it must have a price, and cannot contradict the file', async () => {
    const r = await resolve({ name: 'iShares Core S&P 500 ETF USD Acc', symbol: 'IVV', currency: 'EUR' })
    expect(r.ticker).toBe('SXR8.DE') // IVV was offered by the file and rejected (Acc)
    expect(await resolve({ name: 'Something', symbol: 'ZZZZ' })).toMatchObject({ status: 'unresolved' }) // Yahoo has no price for it
  })

  it('remembers an answer for the session', async () => {
    const fake = fakeYahoo()
    await resolve({ name: 'Nokia', currency: 'EUR' }, fake)
    const n = fake.calls.chart.length
    await resolve({ name: 'Nokia', currency: 'EUR' }, fake)
    expect(fake.calls.chart.length).toBe(n)
  })
})

describe('offline', () => {
  it('reports "error" (not "unresolved"), and does not remember it', async () => {
    const down = vi.fn(async () => { throw new TypeError('offline') })
    expect(await resolve({ name: 'Nokia', currency: 'EUR' }, down)).toEqual({ status: 'error', reason: 'Yahoo could not be reached' })
    expect((await resolve({ name: 'Nokia', currency: 'EUR' })).ticker).toBe('NOKIA.HE')
  })

  it('a 429 from Yahoo is also "could not be reached"', async () => {
    const limited = vi.fn(async () => new Response('', { status: 429 }))
    expect((await resolve({ name: 'Unknown Co', currency: 'USD' }, limited)).status).toBe('error')
  })
})

describe('resolveMany / searchYahoo', () => {
  it('resolves several at once, keyed as asked', async () => {
    const out = await resolveMany([{ key: 'a', name: 'Nokia', currency: 'EUR' }, { key: 'b', name: 'Some Made Up Fund 123' }, { name: 'Nebius' }], { fetchImpl: fakeYahoo() })
    expect(out.get('a').ticker).toBe('NOKIA.HE')
    expect(out.get('b').status).toBe('unresolved')
    expect(out.get('Nebius').ticker).toBe('NBIS')
  })

  it('a search error is thrown so callers can tell "no match" from "could not ask"', async () => {
    await expect(searchYahoo('x', { fetchImpl: async () => new Response('', { status: 500 }) })).rejects.toThrow(/HTTP 500/)
  })
})
