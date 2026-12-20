import { beforeAll, describe, expect, it } from 'vitest'
import { configureFormat } from '../lib/format.js'
import { valueAll } from '../lib/valuation.js'
import { context, valuation } from '../../testing/aiFixture.js'
import { buildBrief } from './brief.js'

beforeAll(() => configureFormat({ locale: 'en-US', currency: valuation.baseCurrency }))

const section = (text) => text.split('\n\n').find((s) => s.startsWith('== CONCENTRATION')) ?? ''
const base = { base: valuation.baseCurrency, toBase: { [valuation.baseCurrency]: 1 } }
const stock = (id, price) => ({ id, providerId: id, name: `Company ${id}`, assetClass: 'stock', currency: valuation.baseCurrency, quantity: 1, source: 'manual', manualPrice: price })
const brief = (holdings) => buildBrief({ valuation: valueAll([{ id: 'a', name: 'A', kind: 'brokerage', accent: '#111', balances: {}, holdings }], {}, base), portfolios: [], historyPoints: [] })

describe('the concentration verdict is worked out in code', () => {
  it('says NOT concentrated when no rule fires, with the numbers and the limits', () => {
    const c = section(buildBrief(context))
    expect(c).toMatch(/Rule check \(general rules of thumb, not portfolio data\): concentrated means one position above 25% of net worth, or one single stock above 20%, or the 5 largest above 60%\./)
    expect(c).toMatch(/Result: NOT concentrated by these rules \(largest position 18\.3%, the 5 largest 46\.6%\)/)
  })

  it('says CONCENTRATED when one single stock passes 20%', () => {
    const c = section(brief([stock('A', 210), stock('B', 300), stock('C', 300), stock('D', 190)]))
    expect(c).toMatch(/Result: CONCENTRATED by these rules \(largest position \d\d\.\d%/)
  })

  it('says CONCENTRATED when the 5 largest pass 60%, even if no single one does', () => {
    const c = section(brief(Array.from({ length: 8 }, (_, i) => stock(`S${i}`, 100 + i * 5))))
    expect(c).toMatch(/Result: CONCENTRATED by these rules/)
  })

  it('does not treat a big fund the same as a big single stock', () => {
    const fund = { ...stock('F', 230), assetClass: 'etf', name: 'World UCITS ETF' } // 23% but a fund: under the 25% single-position rule
    const c = section(brief([fund, ...Array.from({ length: 11 }, (_, i) => stock(`S${i}`, 70))])) // 23% fund and 11 stocks of 7%: the top 5 are 51%
    expect(c).toMatch(/NOT concentrated by these rules \(largest position 2[0-9]\.\d%/)
    expect(c).toMatch(/A fund or ETF spreads its money over many companies; a single stock does not\./)
  })
})
