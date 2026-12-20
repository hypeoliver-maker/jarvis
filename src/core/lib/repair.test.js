import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeYahoo, META, SEARCH } from '../../testing/fakeYahoo.js'
import { clearResolveCache } from '../services/prices/resolve.js'
import { findFixes } from '../services/prices/repair.js'
import { hydrateState, portfolioReducer } from '../store/portfolioReducer.js'
import { contradiction, repairTargets } from './repair.js'

const h = (id, extra) => ({ id, providerId: 'X', name: '', assetClass: 'stock', currency: 'USD', quantity: 10, source: 'yahoo', ...extra })
const q = (ticker, extra) => ({ provider: 'yahoo', longName: META[ticker]?.longName, name: META[ticker]?.shortName, ...extra })
const yq = (h) => `yahoo:${h.providerId}`

beforeEach(clearResolveCache)

describe('contradiction: only what distinguishes instruments counts', () => {
  it('flags IVV held under the name of the Acc UCITS fund (the bug report)', () => {
    expect(contradiction(h('i', { providerId: 'IVV', name: 'iShares Core S&P 500 ETF USD Acc', currency: 'EUR' }), q('IVV'))).toMatch(/Acc.*neither accumulating nor UCITS/)
  })

  it('flags the wrong share class (Mærsk A priced as B)', () => {
    expect(contradiction(h('m', { providerId: 'MAERSK-B.CO', name: 'A.P. Møller - Mærsk A', currency: 'DKK' }), q('MAERSK-B.CO'))).toMatch(/share class A/)
  })

  it('never flags a correct ticker for a different spelling or a renamed company', () => {
    const fine = [
      ['NSIS-B.CO', 'Novonesis B', 'DKK'], // Yahoo still says Novozymes
      ['IMAE.AS', 'iShares Core MSCI Europe UCITS ETF EUR (Acc)', 'EUR'],
      ['SXR8.DE', 'iShares Core S&P 500 ETF USD Acc', 'EUR'],
      ['MAERSK-A.CO', 'A.P.M. - Mærsks A', 'DKK'],
      ['CEG', 'Constellation Energy A', 'USD'],
      ['JNJ', 'Johnson & Johnson', 'USD'],
      ['NOK', 'Nokia', 'EUR'], // a different listing line, not a different instrument: reported elsewhere, not "corrected"
    ]
    for (const [ticker, name, currency] of fine) expect(contradiction(h('x', { providerId: ticker, name, currency }), q(ticker))).toBeNull()
  })

  it('needs Yahoo\'s own description: a Finnhub quote, a missing name or a manual holding is never judged', () => {
    const ivv = h('i', { providerId: 'IVV', name: 'iShares Core S&P 500 ETF USD Acc' })
    expect(contradiction(ivv, { provider: 'finnhub', price: 1 })).toBeNull()
    expect(contradiction(ivv, undefined)).toBeNull()
    expect(contradiction({ ...ivv, name: '' }, q('IVV'))).toBeNull()
    expect(contradiction({ ...ivv, source: 'manual' }, q('IVV'))).toBeNull()
  })
})

const portfolios = [
  {
    id: 'broker-c',
    holdings: [
      h('a', { providerId: 'ARISTA NETWORKS', name: 'Arista Networks' }), // a name typed as a ticker: unpriced
      h('b', { providerId: 'NBIS US', name: 'Nebius' }), // broker format: unpriced
      h('c', { providerId: 'NBIS', name: 'Nebius' }), // fine
      h('d', { source: 'manual', providerId: 'Nokia', name: 'Nokia', manualPrice: 5, importedAt: 1 }), // file snapshot
      h('e', { source: 'manual', providerId: 'Private fund', name: 'Private fund', manualPrice: 100 }), // hand-priced: leave alone
      h('f', { providerId: 'IVV', name: 'iShares Core S&P 500 ETF USD Acc', currency: 'EUR', assetClass: 'etf' }), // priced, but the wrong instrument
    ],
  },
]
const priced = (...unpriced) => ({ byPortfolio: [{ id: 'broker-c', positions: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, priced: !unpriced.includes(id) })) }] })
const quotes = { 'yahoo:IVV': q('IVV'), 'yahoo:NBIS': q('NBIS') }

describe('repairTargets', () => {
  it('picks unpriced live positions, a contradicted ticker and file snapshots in any account - and nothing else', () => {
    expect(repairTargets(portfolios, priced('a', 'b'), quotes).map((t) => t.holdingId)).toEqual(['a', 'b', 'd', 'f'])
  })

  it('carries what the resolver needs: the name, the currency, a ticker-shaped id from the file, and the conflict', () => {
    const t = repairTargets(portfolios, priced('a', 'b'), quotes)
    expect(t[0]).toMatchObject({ name: 'Arista Networks', symbol: null, current: 'ARISTA NETWORKS' }) // a name is not a symbol
    expect(t[1]).toMatchObject({ symbol: 'NBIS', current: 'NBIS US' })
    expect(t[3]).toMatchObject({ holdingId: 'f', currency: 'EUR', current: 'IVV', symbol: null }) // a contradicted ticker is not trusted as a hint
    expect(t[3].conflict).toMatch(/Acc/)
  })

  it('has nothing to do for correct positions (a snapshot is still a fixed value, so it stays a target)', () => {
    expect(repairTargets(portfolios, priced(), { 'yahoo:NBIS': q('NBIS') }).map((t) => t.holdingId)).toEqual(['d'])
    expect(repairTargets([], undefined)).toEqual([])
  })

  it('remembers an earlier "unresolved" reason so it is not stored again', () => {
    const marked = [{ id: 'p', holdings: [h('s', { source: 'manual', providerId: 'X Fund', name: 'X Fund', manualPrice: 1, importedAt: 1, unresolved: 'no listing found for "X Fund"' })] }]
    expect(repairTargets(marked, undefined)[0].flagged).toBe('no listing found for "X Fund"')
  })
})

describe('findFixes', () => {
  const target = (o) => ({ portfolioId: 'p', holdingId: 'x', name: 'n', currency: 'USD', current: null, symbol: null, conflict: null, flagged: null, ...o })

  it('replaces IVV by the instrument the file describes (SXR8.DE for EUR)', async () => {
    const { fixes } = await findFixes([target({ name: 'iShares Core S&P 500 ETF USD Acc', currency: 'EUR', current: 'IVV', conflict: 'the file says Acc...' })], { fetchImpl: fakeYahoo() })
    expect(fixes).toEqual([{ portfolioId: 'p', holdingId: 'x', ticker: 'SXR8.DE' }])
  })

  it('identifies snapshots: Mærsk A (mojibake name) and Brightwater A5 become live positions', async () => {
    const { fixes } = await findFixes([target({ holdingId: 'm', name: 'A.P.M. - MÃ¦rsks A', currency: 'DKK' }), target({ holdingId: 's', name: 'Brightwater Indeks - Alle Markeder A5', currency: 'DKK' })], { fetchImpl: fakeYahoo() })
    expect(fixes.map((f) => [f.holdingId, f.ticker])).toEqual([['m', 'MAERSK-A.CO'], ['s', 'BWIAM.ST']])
  })

  it('a snapshot that cannot be identified is marked with the reason, not given a guess', async () => {
    const { fixes } = await findFixes([target({ name: 'Some Made Up Fund 123', currency: 'DKK' })], { fetchImpl: fakeYahoo() })
    expect(fixes).toEqual([{ portfolioId: 'p', holdingId: 'x', unresolved: 'no listing found for "Some Made Up Fund 123"' }])
  })

  it('a contradicted market ticker with nothing better is marked, with both the conflict and the reason', async () => {
    const fake = fakeYahoo({ searches: { ...SEARCH, 'ishares core s&p 500 ucits etf': [] } })
    const { fixes } = await findFixes([target({ name: 'iShares Core S&P 500 ETF USD Acc', currency: 'EUR', current: 'IVV', conflict: 'the file says Acc' })], { fetchImpl: fake })
    expect(fixes[0].ticker).toBeUndefined()
    expect(fixes[0].unresolved).toMatch(/^IVV: the file says Acc\. no listing could be shown/)
  })

  it('is idempotent: the same reason is not stored twice, and a still-correct ticker is left alone', async () => {
    const reason = 'no listing found for "Some Made Up Fund 123"'
    expect((await findFixes([target({ name: 'Some Made Up Fund 123', currency: 'DKK', flagged: reason })], { fetchImpl: fakeYahoo() })).fixes).toEqual([])
    expect((await findFixes([target({ name: 'Nebius', current: 'NBIS' })], { fetchImpl: fakeYahoo() })).fixes).toEqual([])
  })

  it('clears an earlier "unresolved" when the same ticker turns out to be right', async () => {
    const { fixes } = await findFixes([target({ name: 'Nebius', current: 'NBIS', flagged: 'old reason' })], { fetchImpl: fakeYahoo() })
    expect(fixes).toEqual([{ portfolioId: 'p', holdingId: 'x', ticker: 'NBIS' }])
  })

  it('offline: nothing is concluded and the position is retried later', async () => {
    const down = vi.fn(async () => { throw new TypeError('offline') })
    expect(await findFixes([target({ name: 'Nokia' })], { fetchImpl: down })).toEqual({ fixes: [], retry: ['x'] })
  })
})

describe('holdings/retarget', () => {
  const state = hydrateState({ configured: true, baseCurrency: 'USD', locale: 'en-US', portfolios: [{ id: 'broker-c', name: 'Broker C', kind: 'brokerage', balances: {}, holdings: [
    { id: 'd', providerId: 'Nokia', name: 'Nokia', assetClass: 'stock', currency: 'USD', quantity: 100, avgCost: 4, source: 'manual', manualPrice: 5, importedAt: 1, unresolved: 'old' },
    { id: 'f', providerId: 'IVV', name: 'iShares Core S&P 500 ETF USD Acc', assetClass: 'etf', currency: 'EUR', quantity: 3, source: 'yahoo' },
  ] }] })
  const change = (c) => portfolioReducer(state, { type: 'holdings/retarget', changes: [{ portfolioId: 'broker-c', ...c }] }).portfolios[0].holdings

  it('a ticker turns a snapshot into a live position: quantity, cost and name kept, price stamp and "unresolved" gone', () => {
    const [d, f] = change({ holdingId: 'd', ticker: 'NOK' })
    expect(d).toMatchObject({ id: 'd', source: 'yahoo', providerId: 'NOK', name: 'Nokia', quantity: 100, avgCost: 4 })
    for (const gone of ['manualPrice', 'importedAt', 'unresolved']) expect(d[gone]).toBeUndefined()
    expect(f).toEqual(state.portfolios[0].holdings[1])
  })

  it('a reason marks a position without changing what it is', () => {
    const [, f] = change({ holdingId: 'f', unresolved: 'IVV: the file says Acc...' })
    expect(f).toMatchObject({ source: 'yahoo', providerId: 'IVV', unresolved: 'IVV: the file says Acc...' })
  })
})
