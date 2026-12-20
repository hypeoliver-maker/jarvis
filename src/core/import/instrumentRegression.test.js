import { beforeEach, describe, expect, it } from 'vitest'
import { valueHolding } from '../lib/valuation.js'
import { fakeYahoo, META, SEARCH } from '../../testing/fakeYahoo.js'
import { clearResolveCache } from '../services/prices/resolve.js'
import { sanitizeHolding } from '../store/sanitize.js'
import { runImport } from './pipeline.js'

// Regression tests for the instrument-identification bugs (IVV instead of the UCITS ETF, Mærsk A, Brightwater Indeks), run through the
// whole import pipeline on files shaped like the real exports, against a fake Yahoo that replays what the real one answered.

const DANSKE = 'Værdipapir,Beholdning,Kurs,Val,Markedsværdi,%,G/T %,G/T DKK'
const dkk = (kind = 'brokerage') => ({ portfolio: { id: 'p', name: 'Account', kind }, baseCurrency: 'DKK' })
const run = (rows, { fake = fakeYahoo(), kind, header = DANSKE } = {}) => runImport({ text: [header, ...rows].join('\n'), ...dkk(kind), fetchImpl: fake, now: 1 })
const row = (r, name) => r.rows.find((x) => x.name === name)

beforeEach(clearResolveCache)

describe('1. iShares Core S&P 500 ETF USD Acc in EUR is not IVV', () => {
  const line = 'iShares Core S&P 500 ETF USD Acc,6,87,EUR,"3.900,00",5,1,10'

  it('imports as the UCITS line that trades in EUR', async () => {
    const r = await run([line])
    expect(row(r, 'iShares Core S&P 500 ETF USD Acc')).toMatchObject({ ticker: 'SXR8.DE', treatment: 'live', source: 'yahoo', currency: 'EUR', assetClass: 'etf' })
    expect(r.holdings[0]).toMatchObject({ providerId: 'SXR8.DE', source: 'yahoo', currency: 'EUR' })
    expect(r.holdings.some((h) => h.providerId === 'IVV')).toBe(false)
  })

  it('when the UCITS fund cannot be found, the position is unresolved - IVV is not the fallback', async () => {
    const r = await run([line], { fake: fakeYahoo({ searches: { ...SEARCH, 'ishares core s&p 500 ucits etf': [] } }) })
    expect(row(r, 'iShares Core S&P 500 ETF USD Acc')).toMatchObject({ treatment: 'snapshot', source: 'manual' })
    expect(r.holdings[0].providerId).not.toBe('IVV')
    expect(r.holdings[0].unresolved).toMatch(/IVV/)
    expect(r.holdings[0].manualPrice).toBeGreaterThan(0) // the file's own value is kept
  })

  it('a file that names the US fund without Acc still gets IVV (nothing that worked has changed)', async () => {
    const r = await run(['iShares Core S&P 500 ETF,6,500,USD,"3.900,00",5,1,10'])
    expect(row(r, 'iShares Core S&P 500 ETF').ticker).toBe('IVV')
  })
})

describe('2. A.P. Møller - Mærsk A is identified from the name the bank exports', () => {
  it('repairs the broken encoding, finds the A share, and never the B share or the USD OTC line', async () => {
    const r = await run(['A.P.M. - MÃ¦rsks A,3,1500,DKK,"4.500,00",5,1,10'])
    expect(row(r, 'A.P.M. - Mærsks A')).toMatchObject({ ticker: 'MAERSK-A.CO', treatment: 'live', currency: 'DKK', assetClass: 'stock' })
    expect(r.holdings[0]).toMatchObject({ name: 'A.P.M. - Mærsks A', providerId: 'MAERSK-A.CO', source: 'yahoo' })
    expect(JSON.stringify(r.holdings)).not.toMatch(/MÃ|MAERSK-B|AMKBY/)
  })

  it('the B share is chosen only when the file says B', async () => {
    expect(row(await run(['A.P.M. - Mærsks B,3,1500,DKK,"4.500,00",5,1,10']), 'A.P.M. - Mærsks B').ticker).toBe('MAERSK-B.CO')
  })
})

describe('3. Brightwater Indeks - Alle Markeder A5', () => {
  const line = 'Brightwater Indeks - Alle Markeder A5,10,100,DKK,"1.000,00",5,1,10'

  it('is found as the mutual fund it is, in DKK, in the right share class', async () => {
    const r = await run([line])
    expect(row(r, 'Brightwater Indeks - Alle Markeder A5')).toMatchObject({ ticker: 'BWIAM.ST', treatment: 'live', currency: 'DKK', assetClass: 'etf' })
  })

  it('in a CRYPTO account it is still a fund, not crypto (an account type is a default, never evidence)', async () => {
    expect(row(await run([line], { kind: 'crypto' }), 'Brightwater Indeks - Alle Markeder A5').assetClass).toBe('etf')
  })

  it('...and stays a fund when it is UNRESOLVED too (no Yahoo type to correct it): the name says fund, the account type is only a default', async () => {
    const nothing = fakeYahoo({ searches: {} })
    const r = await run([line], { fake: nothing, kind: 'crypto' })
    expect(r.holdings[0]).toMatchObject({ source: 'manual', assetClass: 'etf' })
    expect(r.holdings[0].unresolved).toBeTruthy()
  })

  it('with only other share classes on offer it is unresolved, explicitly, and keeps its file value', async () => {
    const fake = fakeYahoo({ searches: { ...SEARCH, 'brightwater indeks - alle markeder a5': [], 'brightwater indeks - alle markeder': ['BWIAM.CO', '0P0000BWX5.CO'] } })
    const r = await run([line], { fake })
    expect(r.holdings[0]).toMatchObject({ source: 'manual', unresolved: expect.stringMatching(/share class A5/) })
    expect(r.holdings[0].manualPrice).toBe(100)
    expect(row(r, 'Brightwater Indeks - Alle Markeder A5').notes.join(' ')).toMatch(/not matched to live data/)
  })
})

describe('asset class: the account type is a default, not evidence', () => {
  const SAXO = 'Instrument,Symbol,Antal,Markedsværdi (USD),Valuta'
  const apple = { AAPL: { ...META.ANET, longName: 'Apple Inc.', shortName: 'Apple Inc.', instrumentType: 'EQUITY' } }

  it('a stock verified by Yahoo is a stock even in a crypto account; an ETF by name is an ETF', async () => {
    const fake = fakeYahoo({ metas: { ...META, ...apple } })
    const r = await runImport({ text: [SAXO, 'Apple,AAPL,2,"400,00",USD', 'iShares Core MSCI Europe UCITS ETF EUR (Acc),,3,"300,00",EUR'].join('\n'), portfolio: { id: 'p', name: 'Horizon', kind: 'crypto' }, baseCurrency: 'USD', fetchImpl: fake, now: 1 })
    expect(row(r, 'Apple')).toMatchObject({ ticker: 'AAPL', assetClass: 'stock' })
    expect(row(r, 'iShares Core MSCI Europe UCITS ETF EUR (Acc)')).toMatchObject({ ticker: 'IMAE.AS', assetClass: 'etf' })
  })

  it('a real crypto account still imports its coins as crypto', async () => {
    const r = await runImport({ text: ['Instrument,Antal,Markedsværdi (USD),Valuta', 'Bitcoin,0.5,"30000,00",USD'].join('\n'), portfolio: { id: 'p', name: 'Crypto Exchange', kind: 'crypto' }, baseCurrency: 'USD', fetchImpl: fakeYahoo(), now: 1 })
    expect(row(r, 'Bitcoin')).toMatchObject({ assetClass: 'crypto', source: 'coingecko' })
  })

  it('an instrument that already had a correct file symbol keeps it and its class from the file', async () => {
    const f = fakeYahoo({ metas: { ...META, MCD: { ...META.ANET, longName: "McDonald's Corporation", shortName: "McDonald's Corporation" } } })
    const r = await runImport({ text: [SAXO, "McD,MCD:xnys,11,\"2.000,00\",USD"].join('\n'), portfolio: { id: 'p', name: 'Saxo', kind: 'brokerage' }, baseCurrency: 'USD', fetchImpl: f, now: 1 })
    expect(row(r, 'McD')).toMatchObject({ ticker: 'MCD', treatment: 'live' })
    expect(f.calls.search).toEqual([])
  })
})

describe('an unresolved market position is never priced with a wrong quote', () => {
  const quote = { price: 100, prevClose: 99, currency: 'USD', provider: 'yahoo' }
  const rates = { base: 'USD', toBase: { USD: 1, EUR: 1.1 } }
  const ivv = { id: 'i', providerId: 'IVV', name: 'iShares Core S&P 500 ETF USD Acc', assetClass: 'etf', currency: 'EUR', quantity: 3, source: 'yahoo' }

  it('with a quote and no mark it is priced; marked unresolved it is unpriced and says why', () => {
    expect(valueHolding(ivv, quote, rates)).toMatchObject({ priced: true, valueBase: 300, unresolved: null })
    expect(valueHolding({ ...ivv, unresolved: 'IVV: the file says Acc' }, quote, rates)).toMatchObject({ priced: false, valueBase: 0, unresolved: 'IVV: the file says Acc' })
  })

  it('a file snapshot marked unresolved keeps its value (it was never priced by a wrong instrument)', () => {
    expect(valueHolding({ ...ivv, source: 'manual', providerId: 'Fund', manualPrice: 50, unresolved: 'no listing' }, undefined, rates)).toMatchObject({ priced: true, valueBase: 165, unresolved: 'no listing' })
  })
})

describe('stored data', () => {
  it('a name saved with the wrong encoding is repaired when it is loaded', () => {
    const h = sanitizeHolding({ id: 'a', providerId: 'A.P.M. - MÃ¦rsks A', name: 'A.P.M. - MÃ¦rsks A', assetClass: 'stock', currency: 'DKK', quantity: 3, source: 'manual', manualPrice: 1500, importedAt: 5 })
    expect(h).toMatchObject({ name: 'A.P.M. - Mærsks A', providerId: 'A.P.M. - Mærsks A' })
  })

  it('"unresolved" is kept (trimmed to 240 characters) and a market ticker is never touched by the encoding repair', () => {
    expect(sanitizeHolding({ providerId: 'BWIAM.ST', name: 'x', currency: 'DKK', quantity: 1, source: 'yahoo', unresolved: `  ${'a'.repeat(300)}  ` }).unresolved).toHaveLength(240)
    expect(sanitizeHolding({ providerId: 'MAERSK-A.CO', name: 'A.P. Møller - Mærsk A', currency: 'DKK', quantity: 1, source: 'yahoo' })).toMatchObject({ providerId: 'MAERSK-A.CO', name: 'A.P. Møller - Mærsk A' })
    expect(sanitizeHolding({ providerId: 'X', currency: 'USD', quantity: 1, source: 'yahoo' }).unresolved).toBeUndefined()
  })
})
