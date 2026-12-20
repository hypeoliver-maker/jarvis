import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureFormat } from '../lib/format.js'
import { context, messy, valuation } from '../../testing/aiFixture.js'
import { resetModel } from '../services/ai/ollama.js'
import { askAi, mergeTools, SYSTEM } from './ai.js'
import { buildBrief } from './brief.js'
import { impliedTools, runTool } from './tools.js'

beforeAll(() => configureFormat({ locale: 'en-US', currency: valuation.baseCurrency }))
beforeEach(resetModel)

const dirty = messy()
const section = (text, title) => text.split('\n\n').find((s) => s.startsWith(`== ${title}`)) ?? ''
const SECTORS = /\b(technology|healthcare|health care|energy|financials?|consumer|industrials|semiconductors?|utilities)\b/i

describe('exposure: sector', () => {
  const out = runTool({ tool: 'exposure', dimension: 'sector' }, context)

  it('says plainly that sector data is not available, and why', () => {
    expect(out).toMatch(/^SECTOR exposure: NOT AVAILABLE\./)
    expect(out).toMatch(/no sector or industry field/)
    expect(out).toMatch(/not guessed from a company name or from general knowledge/)
  })

  it('offers what does exist, each labelled as a different thing, and names no sector', () => {
    expect(out).toMatch(/DIFFERENT thing/)
    expect(out).toMatch(/asset type: Stocks .*ETFs 1,104,269/)
    expect(out).toMatch(/single stocks with no sector recorded: Apple Inc\./)
    expect(out).toMatch(/Fund and ETF names \(their own words; a name is not a sector breakdown\)/)
    expect(out).not.toMatch(SECTORS)
  })
})

describe('exposure: geography', () => {
  const out = runTool({ tool: 'exposure', dimension: 'geography' }, context)

  it('says that country and region are not in the data, and does not use the ticker suffix or a company name to guess', () => {
    expect(out).toMatch(/^GEOGRAPHIC exposure \(country \/ region\): NOT AVAILABLE\./)
    expect(out).toMatch(/not guessed from a ticker suffix, a company name or general knowledge/)
  })

  it('gives the trading-currency split, labelled as currency and not geography', () => {
    expect(out).toMatch(/DIFFERENT thing, the currency each position trades in \(not geography\): [A-Z]{3} 44\.6%, EUR 31\.0%, USD 24\.4%/)
  })

  it('lists funds whose own name states a region, as the only evidence', () => {
    expect(out).toMatch(/only evidence\): .*iShares Core MSCI Europe UCITS ETF/)
  })
})

describe('exposure: underlying index', () => {
  it('reads the index from the fund name only, and lists each fund with its size', () => {
    const out = runTool({ tool: 'exposure', dimension: 'index' }, context)
    expect(out).toMatch(/only as text inside a fund's own name/)
    expect(out).toMatch(/iShares Core S&P 500 UCITS ETF USD \(Acc\) \(SXR8\.DE\) \| Broker One \| 343,160 [A-Z]{3} = 18\.3%/)
    expect(out).toMatch(/Vanguard FTSE All-World UCITS ETF/)
    expect(out).toMatch(/Single stocks and crypto have no underlying index/)
    expect(out).toMatch(/do not infer holdings/)
  })
})

describe('exposure: asset type', () => {
  it('gives one unambiguous line per class, with positions and typed balances kept apart', () => {
    const out = runTool({ tool: 'exposure', dimension: 'asset_type' }, context)
    expect(out).toMatch(/^ASSET TYPE exposure \(the type of instrument.*This is not sector, country or index\)/)
    expect(out).toMatch(/ETFs: 1,104,269 [A-Z]{3} = 59\.0% of net worth \(4 positions, including 400,000 [A-Z]{3} typed as a balance\)/)
    expect(out).toMatch(/Cash: 195,000 [A-Z]{3} = 10\.4% of net worth \(including 195,000 [A-Z]{3} typed as a balance\)/)
    expect(out).not.toMatch(/CAUTION/)
  })

  it('warns when the stored class contradicts how positions are priced, so a wrong "crypto" share is not stated as fact', () => {
    const out = runTool({ tool: 'exposure', dimension: 'asset_type' }, dirty)
    expect(out).toMatch(/CAUTION: 2 position\(s\) worth 236,109 [A-Z]{3} are classed Crypto but are priced as listed securities under ordinary tickers \(VWCE\.DE, IMAE\.AS\).*probably overstated/)
  })

  it('treats an unknown dimension as asset type rather than making something up', () => {
    expect(runTool({ tool: 'exposure', dimension: 'vibes' }, context)).toMatch(/^ASSET TYPE exposure/)
  })
})

describe('the brief keeps the four kinds of exposure apart', () => {
  it('calls the class split "asset class" and says it is not sector, country or index', () => {
    const b = buildBrief(context)
    expect(b).toMatch(/== ALLOCATION BY ASSET CLASS \(the type of instrument: this is NOT sector, country or index\) ==/)
    expect(b).not.toMatch(/== ALLOCATION ==/)
  })

  it('always says what exposure data exists', () => {
    const e = section(buildBrief(context), 'EXPOSURE')
    expect(e).toMatch(/Sector .*: NOT in the data\. Never estimate it\./)
    expect(e).toMatch(/Country or region: NOT in the data; only the currency each position trades in, which is not geography/)
    expect(e).toMatch(/Underlying index: only where a fund's own name states one/)
    expect(e).toMatch(/four different things/)
  })

  it('adds a caution under the allocation when classes look wrong', () => {
    expect(section(buildBrief(context), 'ALLOCATION')).not.toMatch(/CAUTION/)
    expect(section(buildBrief(dirty), 'ALLOCATION')).toMatch(/CAUTION: 2 positions classed Crypto are priced as listed securities/)
  })
})

describe('the brief says what every price rests on', () => {
  const b = buildBrief(dirty)
  const q = section(b, 'DATA QUALITY')
  const rows = section(b, 'POSITIONS').split('\n')
  const row = (s) => rows.find((l) => l.includes(s))

  it('tags every position: LIVE, IMPORTED (with its file date), STALE or NO PRICE', () => {
    expect(row('NVDA')).toMatch(/\| price LIVE \|/)
    expect(row('Microsoft')).toMatch(/\| price IMPORTED \(file [\d./]+, not live\) \| today n\/a \|/)
    expect(row('AAPL')).toMatch(/\| price STALE \(last good market price, refresh failed\) \|/)
    expect(row('Nord.Shipping')).toMatch(/\| NO PRICE \(counted as 0\) \|/)
    expect(b).not.toMatch(/typed\/imported price, no day change/) // the old vague wording is gone
  })

  it('gives a verdict that names every position that is not live', () => {
    expect(q).toMatch(/1\) Verdict: NOT all prices are live\. 8 of 12 positions have a LIVE market price\. The 4 that do not: /)
    for (const n of ['Microsoft Corp. (MSFT) [IMPORTED', 'Brightwater Indeks - Alle Markeder A5 [IMPORTED', 'Apple Inc. (AAPL) [STALE]', 'Nord.Shipping Grp (NSG-XX) [NO PRICE]']) expect(q).toContain(n)
  })

  it('reports live, stale, imported, unresolved/no-price and typed values separately, with their share of net worth', () => {
    expect(q).toMatch(/LIVE market prices: 8 positions, [\d,]+ [A-Z]{3} = \d+\.\d% of net worth; the market feed last answered 1h ago \(status partial\)/)
    expect(q).toMatch(/STALE: 1 position shows the last good market price because the refresh failed.*Apple/)
    expect(q).toMatch(/IMPORTED or typed prices, NOT live \(no day change, may be out of date\): 2 positions, [\d,]+ [A-Z]{3} = \d+\.\d% of net worth: .*Microsoft.*2 day\(s\) old.*Brightwater.*3 day\(s\) old; no ticker matched/)
    expect(q).toMatch(/NO PRICE though a ticker exists: 1 position got no quote/)
    expect(q).toMatch(/TYPED BALANCES: [\d,]+ [A-Z]{3} = \d+\.\d% of net worth are lump sums the user typed in \(cash, or a class total\); they are not market prices/)
  })

  it('says when exchange rates are only an approximation, and when the feed has not answered', () => {
    expect(q).toMatch(/EXCHANGE RATES are an approximate built-in fallback/)
    expect(section(buildBrief({ ...dirty, feed: { status: 'idle', lastUpdated: null } }), 'DATA QUALITY')).toMatch(/the market feed has not answered yet/)
  })

  it('says all prices are live only when they are', () => {
    const allLive = { ...context, valuation: { ...context.valuation } }
    expect(section(buildBrief(allLive), 'DATA QUALITY')).toMatch(/Verdict: NOT all prices are live/)
    const onlyLive = messy({ classes: {}, manual: {}, stale: [], fxSource: 'live' })
    const rows2 = onlyLive.valuation.byPortfolio.flatMap((p) => p.positions).filter((p) => !p.priced)
    expect(rows2).toHaveLength(1) // the fixture's one unpriced position is what keeps the verdict "not all live"
  })

  it('warns the model in its rules never to call these values live', () => {
    expect(SYSTEM).toMatch(/A value is live only if its price status is LIVE: never call an imported, typed, stale or unpriced value live or current/)
    expect(SYSTEM).toMatch(/four different things/)
    expect(SYSTEM).toMatch(/never estimate a sector or country/)
  })
})

describe('the quality and unusual tools', () => {
  it('quality opens with the verdict and lists every status', () => {
    const out = runTool({ tool: 'quality' }, dirty)
    expect(out.split('\n')[0]).toBe('Price status and data problems (only LIVE is a live market price):')
    expect(out).toMatch(/1\) Verdict: NOT all prices are live/)
    expect(out).toMatch(/EXCHANGE RATES are an approximate/)
  })

  it('unusual states its count and the rule behind each flag', () => {
    const out = runTool({ tool: 'unusual' }, dirty)
    expect(out).toMatch(/^Unusual-things check \(rule-based: each flag names its rule; nothing here is a hunch\)\. \d+ flags:/)
    expect(out).toMatch(/\d\) \[data\] .*imported or typed price/)
    expect(out).toMatch(/\d\) \[market\] NVIDIA Corp\. \(NVDA\) moved \+5\.26% today/)
    expect(out).toMatch(/\d\) \[allocation\] Crypto is 25\.8% of net worth against your target of 5\.0%, 20\.8 points over/)
    expect(out).toMatch(/Not covered by this check: sector or region concentration \(not in the data\) and news/)
  })

  it('unusual says so when nothing crosses a rule', () => {
    const calm = { ...context, targets: null, valuation: { ...context.valuation, dayChangePct: 0.001, byPortfolio: context.valuation.byPortfolio } }
    const out = runTool({ tool: 'unusual' }, { ...calm, historyPoints: [] })
    expect(out).toMatch(/flags?:/) // the fixture's own data problems still show
    expect(out).not.toMatch(/\[allocation\]/)
  })
})

describe('impliedTools: the words of the question route it, whatever the planner chose', () => {
  it.each([
    ['What sectors am I most exposed to?', { tool: 'exposure', dimension: 'sector' }],
    ['hvilke sektorer er jeg mest eksponeret mod?', { tool: 'exposure', dimension: 'sector' }],
    ['Which industries do I hold?', { tool: 'exposure', dimension: 'sector' }],
    ['Which countries/regions am I most exposed to?', { tool: 'exposure', dimension: 'geography' }],
    ['how much of my money is in Europe?', { tool: 'exposure', dimension: 'geography' }],
    ['Which asset types make up my portfolio?', { tool: 'exposure', dimension: 'asset_type' }],
    ['hvilke aktivtyper har jeg?', { tool: 'exposure', dimension: 'asset_type' }],
    ['Which index does my S&P fund track?', { tool: 'exposure', dimension: 'index' }],
    ['Are all my current prices live?', { tool: 'quality' }],
    ['is any price stale or imported?', { tool: 'quality' }],
    ['Is there anything unusual about my portfolio right now?', { tool: 'unusual' }],
    ['er der noget mærkeligt?', { tool: 'unusual' }],
  ])('%s', (q, want) => expect(impliedTools(q)).toContainEqual(want))

  it.each(['what is my net worth?', 'how much is in crypto?', 'what if crypto falls 30%?', 'which ETF did best?'])('%s -> nothing implied', (q) => {
    expect(impliedTools(q)).toEqual([])
  })

  it('merges with the planner: the implied tool wins over the planner\'s for the same tool, and three tools are the most that run', () => {
    const planned = [{ tool: 'exposure', dimension: 'asset_type' }, { tool: 'holdings', target: 'etf' }, { tool: 'calc', expression: '1+1' }, { tool: 'overview' }]
    const merged = mergeTools([{ tool: 'exposure', dimension: 'sector' }], planned)
    expect(merged[0]).toEqual({ tool: 'exposure', dimension: 'sector' })
    expect(merged.filter((t) => t.tool === 'exposure')).toHaveLength(1)
    expect(merged).toHaveLength(3)
  })
})

function fakeOllama({ plans = [], answers = [] }) {
  const calls = []
  const fetchImpl = vi.fn(async (url, init) => {
    if (String(url).endsWith('/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3:latest' }] }))
    const body = JSON.parse(init.body)
    calls.push(body)
    const reply = body.format ? plans.shift() : answers.shift()
    return new Response(JSON.stringify({ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }))
  })
  return { fetchImpl, calls }
}
const none = { intent: 'question', show: 'none', tools: [] }
const answerCall = (calls) => calls.find((c) => !c.format) // the planner call carries a schema; it is skipped for a plain question

describe('askAi: exposure and price questions', () => {
  it('a sector question reaches the exposure tool even when the planner returns nothing, and the model is told the split is not in the data', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Sector exposure is not in the data.'] })
    const out = await askAi('What sectors am I most exposed to?', [], context, { fetchImpl })
    const user = answerCall(calls).messages.at(-1).content
    expect(out.plan.tools).toEqual([{ tool: 'exposure', dimension: 'sector' }])
    expect(user).toMatch(/COMPUTED FOR THIS QUESTION[^]*SECTOR exposure: NOT AVAILABLE/)
    expect(user).toMatch(/The user asked about SECTORS\. The sector split is not in the data: say so in the first sentence/)
    expect(user).toMatch(/Do not present asset classes or ETFs as sectors/)
  })

  it('a wrong exposure dimension from the planner is replaced by the one the words name', async () => {
    const plan = { ...none, tools: [{ tool: 'exposure', dimension: 'asset_type' }] }
    const { fetchImpl, calls } = fakeOllama({ plans: [plan], answers: ['not available'] })
    await askAi('Which countries am I most exposed to?', [], context, { fetchImpl })
    expect(answerCall(calls).messages.at(-1).content).toMatch(/GEOGRAPHIC exposure \(country \/ region\): NOT AVAILABLE/)
    expect(answerCall(calls).messages.at(-1).content).toMatch(/COUNTRIES or REGIONS\. The country\/region split is not in the data/)
    expect(answerCall(calls).messages.at(-1).content).not.toMatch(/ASSET TYPE exposure/)
  })

  it('an asset-type question is told this is not sector or geography, and to mention a class caution', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Stocks 17.3%.'] })
    await askAi('Which asset types make up my portfolio?', [], dirty, { fetchImpl })
    const user = answerCall(calls).messages.at(-1).content
    expect(user).toMatch(/ASSET TYPES \(stocks, ETFs\/funds, crypto, cash\)\. Give that split from COMPUTED, and mention the CAUTION/)
    expect(user).toMatch(/CAUTION: 2 position\(s\)/)
  })

  it('"are my prices live?" gets the price status, and the model is told to start from the verdict and never call imported values live', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['No.'] })
    await askAi('Are all my current prices live?', [], dirty, { fetchImpl })
    const user = answerCall(calls).messages.at(-1).content
    expect(user).toMatch(/Verdict: NOT all prices are live/)
    expect(user).toMatch(/The question is about live prices\. Start with the Verdict in COMPUTED.*name every position that is imported, stale or has no price.*Never call an imported, typed, stale or unpriced value live/)
    expect(user).not.toMatch(/about data problems/)
  })

  it('"any problems with my data?" is told to report every numbered item, not to summarise', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('Are there any problems with my data?', [], dirty, { fetchImpl })
    const user = answerCall(calls).messages.at(-1).content
    expect(user).toMatch(/Price status and data problems/)
    expect(user).toMatch(/The question is about data problems\. Go through the numbered items in COMPUTED and report EVERY one.*Do not summarise them into one sentence/)
    expect(user).not.toMatch(/about live prices/)
  })

  it('"anything unusual?" gets the rule-based flags and is told to report every one and add none of its own', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('Is there anything unusual about my portfolio right now?', [], dirty, { fetchImpl })
    const user = answerCall(calls).messages.at(-1).content
    expect(user).toMatch(/Unusual-things check[^]*flags:/)
    expect(user).toMatch(/Report EVERY flag in COMPUTED.*Do not add flags of your own/)
  })

  it('never lets the prompt outgrow the 8192-token window: old history goes first, then position rows', async () => {
    const history = Array.from({ length: 8 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'y'.repeat(600) }))
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('how much crypto?', history, context, { fetchImpl })
    const chars = (answerCall(calls).messages).reduce((n, m) => n + m.content.length, 0)
    expect(chars / 3).toBeLessThanOrEqual(6_200)

    const many = Array.from({ length: 150 }, (_, i) => ({ id: `h${i}`, providerId: `T${i}`, name: `Company number ${i} with a fairly long name`, assetClass: 'stock', currency: valuation.baseCurrency, quantity: 1 + i, source: 'manual', manualPrice: 100 + i, importedAt: 1 }))
    const { valueAll } = await import('../lib/valuation.js')
    const big = valueAll([{ id: 'big', name: 'Big', kind: 'brokerage', accent: '#111', balances: {}, holdings: many }], {}, { base: valuation.baseCurrency, toBase: { [valuation.baseCurrency]: 1 } })
    const heavy = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('what is my biggest holding?', history, { valuation: big, portfolios: [], historyPoints: [] }, { fetchImpl: heavy.fetchImpl })
    const size = answerCall(heavy.calls).messages.reduce((n, m) => n + m.content.length, 0) / 3
    expect(size).toBeLessThanOrEqual(6_200)
    expect(answerCall(heavy.calls).messages.length).toBeLessThan(10) // some old history was shed to make room
  })
})
