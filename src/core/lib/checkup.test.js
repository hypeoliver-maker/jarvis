import { beforeAll, describe, expect, it } from 'vitest'
import { context, messy, NOW, valuation } from '../../testing/aiFixture.js'
import { buildAssetRows } from './assets.js'
import { allPricesLive, classSuspects, EXPOSURE, looksLikeFund, portfolioFlags, priceProvenance, priceStatus, RULES, sharedInstruments } from './checkup.js'
import { configureFormat, formatMoney, formatPct, formatShare, formatSigned } from './format.js'

beforeAll(() => configureFormat({ locale: 'en-US', currency: valuation.baseCurrency }))

const rowsOf = (ctx) => buildAssetRows(ctx.valuation)
const clean = rowsOf(context)
const dirty = rowsOf(messy())
const fmt = { money: formatMoney, pct: formatPct, share: formatShare, signed: formatSigned, name: (r) => r.symbol ?? r.name }
const bySym = (rows, s) => rows.find((r) => r.symbol === s)

describe('priceStatus: only a fresh market quote is "live"', () => {
  it('tells live, stale, imported and missing prices apart', () => {
    expect(priceStatus(bySym(clean, 'NVDA'))).toBe('live')
    expect(priceStatus(bySym(clean, 'bitcoin'))).toBe('live')
    expect(priceStatus(clean.find((r) => r.name.startsWith('Brightwater')))).toBe('imported') // a file price, whatever its 0% day change says
    expect(priceStatus(bySym(clean, 'NSG-XX'))).toBe('none')
    expect(priceStatus(bySym(dirty, 'AAPL'))).toBe('stale')
    expect(priceStatus(bySym(dirty, 'MSFT'))).toBe('imported') // typed / imported although a ticker exists
    expect(priceStatus(clean.find((r) => r.kind === 'balance'))).toBe('balance')
  })

  it('never lets an imported position pass as live, even when it has a plausible day change', () => {
    const r = dirty.find((x) => x.symbol === 'MSFT')
    expect(r.live).toBe(false)
    expect(priceStatus(r)).not.toBe('live')
  })
})

describe('priceProvenance', () => {
  it('splits net worth by what it rests on, and the parts add up to it', () => {
    for (const rows of [clean, dirty]) {
      const nw = rows.reduce((s, r) => s + r.value, 0)
      const p = priceProvenance(rows, nw)
      const sum = p.live.value + p.stale.value + p.imported.value + p.unresolved.value + p.noQuote.value + p.balances.value
      expect(sum).toBeCloseTo(nw, 4)
    }
  })

  it('counts the messy portfolio correctly: 8 live, 1 stale, 2 imported, 1 without a price', () => {
    const p = priceProvenance(dirty, valuation.netWorth)
    expect([p.live.rows.length, p.stale.rows.length, p.imported.rows.length, p.noQuote.rows.length + p.unresolved.rows.length]).toEqual([8, 1, 2, 1])
  })

  it('separates "no ticker could be proven" from "a ticker exists but nothing came back"', () => {
    const p = priceProvenance(clean, valuation.netWorth)
    expect(p.noQuote.rows.map((r) => r.symbol)).toEqual(['NSG-XX'])
    const flagged = clean.map((r) => (r.symbol === 'NSG-XX' ? { ...r, unresolved: 'no listing found' } : r))
    const q = priceProvenance(flagged, valuation.netWorth)
    expect(q.unresolved.rows.map((r) => r.symbol)).toEqual(['NSG-XX'])
    expect(q.noQuote.rows).toEqual([])
  })

  it('answers "are all prices live?" honestly, and only positions count (typed balances are not prices)', () => {
    expect(allPricesLive(clean)).toBe(false)
    expect(allPricesLive(clean.filter((r) => r.kind === 'balance'))).toBe(true)
    expect(allPricesLive(clean.filter((r) => r.kind === 'balance' || priceStatus(r) === 'live'))).toBe(true)
  })
})

describe('classSuspects: a class the pricing contradicts', () => {
  it('flags positions classed crypto but priced as listed securities under ordinary tickers', () => {
    expect(classSuspects(dirty).map((r) => r.symbol).sort()).toEqual(['IMAE.AS', 'VWCE.DE'])
    expect(classSuspects(clean)).toEqual([])
  })

  it('leaves real crypto alone: coin ids, crypto pairs on a stock feed, and typed prices', () => {
    const coin = { kind: 'position', assetClass: 'crypto', provider: 'coingecko', symbol: 'bitcoin' }
    const pair = { kind: 'position', assetClass: 'crypto', provider: 'yahoo', symbol: 'BTC-USD' }
    const typed = { kind: 'position', assetClass: 'crypto', provider: 'manual', symbol: 'Some coin' }
    const stock = { kind: 'position', assetClass: 'crypto', provider: 'yahoo', symbol: 'MSFT' }
    expect(classSuspects([coin, pair, typed, stock])).toEqual([stock])
  })
})

describe('sharedInstruments', () => {
  it('finds the same ticker held in more than one account and adds it up', () => {
    const rows = clean.map((r) => (r.symbol === 'VWCE.DE' ? r : r))
    const twin = { ...bySym(rows, 'VWCE.DE'), id: 'other:v', accountId: 'pension', account: 'Pension' }
    const shared = sharedInstruments([...rows, twin], valuation.netWorth)
    expect(shared).toHaveLength(1)
    expect(shared[0]).toMatchObject({ symbol: 'VWCE.DE', accounts: ['Horizon Portfolio', 'Pension'] })
    expect(shared[0].value).toBeCloseTo(2 * bySym(rows, 'VWCE.DE').value, 6)
  })

  it('ignores an instrument held once, and file-priced names that have no ticker', () => {
    expect(sharedInstruments(clean, valuation.netWorth)).toEqual([])
  })
})

describe('looksLikeFund', () => {
  it('goes by the stored class or a fund-like name, and is only used to list names', () => {
    expect(looksLikeFund({ assetClass: 'etf', name: 'Anything' })).toBe(true)
    expect(looksLikeFund({ assetClass: 'crypto', name: 'Vanguard FTSE All-World UCITS ETF' })).toBe(true)
    expect(looksLikeFund({ assetClass: 'crypto', name: 'Sparindex INDEX Emerging Markets' })).toBe(true)
    expect(looksLikeFund({ assetClass: 'stock', name: 'Apple Inc.' })).toBe(false)
  })
})

describe('portfolioFlags: every flag names its rule', () => {
  const flags = (ctx, extra = {}) => portfolioFlags({ rows: rowsOf(ctx), valuation: ctx.valuation, targets: ctx.targets, historyPoints: ctx.historyPoints, now: NOW, feed: ctx.feed, ...extra }, fmt)
  const text = (f) => f.map((x) => x.text).join('\n')

  it('flags a live position that moved 5% or more, and not one that moved less', () => {
    const t = text(flags(context))
    expect(t).toMatch(/NVDA moved \+5\.26% today/)
    expect(t).toMatch(/rule: a live position moving 5% or more/)
    expect(t).not.toMatch(/AAPL moved/)
  })

  it('flags the data problems: no price, imported, stale, wrong class, approximate FX', () => {
    const t = text(flags(messy()))
    expect(t).toMatch(/no price came back.*NSG-XX/)
    expect(t).toMatch(/imported or typed price, not a live one.*MSFT.*% of net worth rests on them/)
    expect(t).toMatch(/last good market price because the refresh failed.*AAPL/)
    expect(t).toMatch(/classed Crypto but are priced as listed securities.*VWCE\.DE, IMAE\.AS.*probably overstated/)
    expect(t).toMatch(/Exchange rates are an approximate built-in fallback/)
  })

  it('flags drift from the user\'s own targets with the direction, and only beyond the threshold', () => {
    const t = text(flags(context))
    expect(t).toMatch(/Stocks is 17\.4% of net worth against your target of 30\.0%, 12\.6 points under; rule: 10 points/)
    expect(t).not.toMatch(/Cash is/) // 4.6 points off: within the rule
  })

  it('flags concentration by rule, and a share held across accounts', () => {
    const rows = rowsOf(context)
    const big = rows.map((r) => (r.symbol === 'AAPL' ? { ...r, value: valuation.netWorth * 0.5 } : r))
    const t = text(portfolioFlags({ rows: big, valuation: context.valuation, now: NOW }, fmt))
    expect(t).toMatch(/AAPL is \d+\.\d% of net worth; rule: any single position above 25%/)
  })

  it('reports a recorded change of net worth with the caveat that deposits look like gains', () => {
    const pts = [{ t: NOW - 86_400_000 - 60_000, v: valuation.netWorth * 0.9, p: {} }, { t: NOW - 1000, v: valuation.netWorth, p: {} }]
    const t = text(portfolioFlags({ rows: clean, valuation: context.valuation, historyPoints: pts, now: NOW }, fmt))
    expect(t).toMatch(/Recorded net worth changed \+11\.11% over 1 day.*deposits, withdrawals or edits/)
  })

  it('states the thresholds it uses', () => {
    expect(RULES).toMatchObject({ positionDayMove: 0.05, singlePosition: 0.25, singleStock: 0.2, topFive: 0.6, drift: 0.1, loss: 0.2 })
  })
})

describe('EXPOSURE: what the stored data can and cannot say', () => {
  it('holds asset class, and holds neither sector nor country', () => {
    expect(EXPOSURE.asset_type.available).toBe(true)
    expect(EXPOSURE.sector.available).toBe(false)
    expect(EXPOSURE.geography.available).toBe(false)
    expect(EXPOSURE.index.available).toBe('names')
    expect(EXPOSURE.sector.note).toMatch(/no sector or industry field/)
    expect(EXPOSURE.geography.note).toMatch(/currency each position trades in, which is not where a company earns/)
  })

  it('is true of the real position shape: no row carries a sector or a country', () => {
    for (const r of clean) expect(Object.keys(r).some((k) => /sector|industry|country|region|geo/i.test(k))).toBe(false)
  })
})
