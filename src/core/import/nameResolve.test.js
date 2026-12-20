import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeYahoo, META, SEARCH } from '../../testing/fakeYahoo.js'
import { clearResolveCache } from '../services/prices/resolve.js'
import { runImport } from './pipeline.js'

const portfolio = { id: 'broker-c', name: 'Broker C', kind: 'brokerage' }
const run = (csv, fetchImpl, over = {}) => runImport({ text: csv, portfolio, baseCurrency: 'USD', fetchImpl, now: 1, ...over })
const byName = (r) => Object.fromEntries(r.rows.map((x) => [x.name, x]))
const withMetas = (extra, searches = SEARCH) => fakeYahoo({ metas: { ...META, ...extra }, searches })
const hims = { HIMS: { ...META.ANET, longName: 'Hims & Hers Health, Inc.', shortName: 'Hims & Hers Health' } }

beforeEach(clearResolveCache)

describe('name-only exports (the name-only export case)', () => {
  const csv = ['Instrument,Antal,Markedsværdi (USD),Valuta', 'Arista Networks,10,"1.200,00",USD', 'Constellation Energy,20,"900,00",USD', 'Nebius,5,"600,00",USD', 'Nokia,100,"500,00",USD', 'Johnson & Johnson,8,"400,00",USD'].join('\n')

  it('turns every name into a live Yahoo position instead of a fixed file value', async () => {
    const r = await run(csv, fakeYahoo())
    expect(r.ok).toBe(true)
    expect(Object.values(byName(r)).map((x) => [x.name, x.ticker, x.treatment, x.source])).toEqual([
      ['Arista Networks', 'ANET', 'live', 'yahoo'],
      ['Constellation Energy', 'CEG', 'live', 'yahoo'],
      ['Nebius', 'NBIS', 'live', 'yahoo'],
      ['Nokia', 'NOK', 'live', 'yahoo'],
      ['Johnson & Johnson', 'JNJ', 'live', 'yahoo'],
    ])
    expect(r.holdings.every((h) => h.source === 'yahoo' && h.manualPrice == null && h.unresolved == null)).toBe(true)
    expect(r.report.warnings.join(' ')).toMatch(/5 instruments without a usable ticker were identified by name and checked/)
  })

  it('an instrument Yahoo cannot price stays a snapshot, EXPLICITLY marked unresolved, with its file value', async () => {
    const { NOK, ...withoutNok } = META
    const r = await run(csv, fakeYahoo({ metas: withoutNok, searches: { ...SEARCH, nokia: [] } }))
    const nokia = byName(r).Nokia
    expect(nokia).toMatchObject({ treatment: 'snapshot', source: 'manual', value: 500 })
    expect(nokia.unresolved).toMatch(/no listing/)
    expect(r.holdings.find((h) => h.name === 'Nokia')).toMatchObject({ source: 'manual', unresolved: expect.stringMatching(/no listing/) })
    expect(byName(r)['Arista Networks']).toMatchObject({ treatment: 'live', ticker: 'ANET' })
    expect(r.report.warnings.join(' ')).toMatch(/1 instrument could not be matched to live data and keeps the file's value, marked UNRESOLVED/)
  })

  it('finds a company that is not in the dictionary through Yahoo search, and checks the result', async () => {
    const one = ['Instrument,Antal,Markedsværdi (USD),Valuta', 'Hims & Hers Health,3,"90,00",USD'].join('\n')
    const searches = { ...SEARCH, 'hims & hers health': ['HIMS'] }
    expect(byName(await run(one, withMetas(hims, searches)))['Hims & Hers Health']).toMatchObject({ ticker: 'HIMS', treatment: 'live' })
    clearResolveCache()
    expect(byName(await run(one, withMetas({}, searches)))['Hims & Hers Health']).toMatchObject({ treatment: 'snapshot' }) // Yahoo has no price for what search returned
  })
})

describe('wrong ticker formats', () => {
  const csv = (rows) => ['Instrument,Symbol,Antal,Markedsværdi (USD),Valuta', ...rows].join('\n')

  it('a broker-style symbol ("NBIS US") is cleaned before Yahoo is asked, with no search at all', async () => {
    const f = fakeYahoo()
    const r = await run(csv(['Nebius,NBIS US,5,"600,00",USD']), f)
    expect(byName(r).Nebius).toMatchObject({ ticker: 'NBIS', treatment: 'live' })
    expect(f.calls.search).toEqual([])
  })

  it('a ticker Yahoo does not know is replaced by the instrument identified from the name', async () => {
    const r = await run(csv(['Nebius,NEBIUS,5,"600,00",USD', 'Nokia,NOKIA,100,"500,00",USD']), fakeYahoo())
    expect(byName(r).Nebius).toMatchObject({ ticker: 'NBIS', treatment: 'live' })
    expect(byName(r).Nokia).toMatchObject({ ticker: 'NOK', treatment: 'live' })
  })

  it('leaves working tickers alone and asks nothing extra', async () => {
    const f = withMetas({ NVDA: { ...META.ANET, longName: 'NVIDIA Corporation', shortName: 'NVIDIA Corporation' } })
    const r = await run(csv(['NVIDIA,NVDA,2,"400,00",USD']), f)
    expect(byName(r).NVIDIA).toMatchObject({ ticker: 'NVDA', treatment: 'live' })
    expect(r.report.warnings.join(' ')).not.toMatch(/identified by name/)
    expect(f.calls.chart).toEqual(['NVDA'])
    expect(f.calls.search).toEqual([])
  })
})

describe('offline', () => {
  it('nothing is concluded: a name keeps its file value and the preview says prices are unverified (no unverified "live" guess)', async () => {
    const down = vi.fn(async () => { throw new TypeError('offline') })
    const r = await run(['Instrument,Antal,Markedsværdi (USD),Valuta', 'Constellation Energy,20,"900,00",USD'].join('\n'), down)
    expect(r.ok).toBe(true)
    expect(byName(r)['Constellation Energy']).toMatchObject({ treatment: 'snapshot', value: 900 })
    expect(byName(r)['Constellation Energy'].unresolved).toBeNull() // not "unresolved": it was never checked
    expect(r.report.warnings.join(' ')).toMatch(/could not be checked against Yahoo/)
  })
})
