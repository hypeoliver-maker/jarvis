import { beforeAll, describe, expect, it } from 'vitest'
import { configureFormat } from '../lib/format.js'
import { valueAll } from '../lib/valuation.js'
import { context, valuation } from '../../testing/aiFixture.js'
import { buildBrief, nameOf, topicsOf, wantsMarket } from './brief.js'

beforeAll(() => configureFormat({ locale: 'en-US', currency: valuation.baseCurrency }))

const brief = (o = {}) => buildBrief(context, o)
const section = (text, title) => text.split('\n\n').find((s) => s.startsWith(`== ${title}`)) ?? ''

describe('buildBrief', () => {
  it('has the labelled sections a model can answer from', () => {
    const b = brief()
    for (const t of ['OVERVIEW', 'DATA QUALITY', 'ALLOCATION', 'TARGET ALLOCATION', 'ACCOUNTS', 'PROFIT AND LOSS', 'CONCENTRATION', 'WHAT MOVED TODAY', 'NET WORTH HISTORY', 'POSITIONS', 'BALANCES']) expect(section(b, t), t).not.toBe('')
  })

  it('states net worth, the day change and the allocation exactly as the app shows them', () => {
    const b = brief()
    expect(b).toMatch(/Net worth 1,870,187 [A-Z]{3}\. Today \+1,597/)
    expect(section(b, 'ALLOCATION')).toMatch(/ETFs 1,104,269 [A-Z]{3} \(59\.0%\)/)
  })

  it('says what cannot be trusted: the unpriced position and the imported price', () => {
    const q = section(brief(), 'DATA QUALITY')
    expect(q).toMatch(/1\) Verdict: NOT all prices are live\./)
    expect(q).toMatch(/IMPORTED or typed prices, NOT live.*Brightwater.*from a file dated/)
    expect(q).toMatch(/NO PRICE though a ticker exists.*Nord\.Shipping Grp/)
    expect(q).toMatch(/positions have no P&L figure/)
    expect(q).toMatch(/covers only 10 of 12 positions/)
  })

  it('keeps typed balances apart from positions, so the "largest position" is a real instrument', () => {
    const b = brief()
    expect(section(b, 'CONCENTRATION')).toMatch(/largest position is iShares Core S&P 500 UCITS ETF USD \(Acc\) \(SXR8\.DE\)/)
    expect(section(b, 'BALANCES')).toMatch(/ETFs balance \| Pension/)
    expect(section(b, 'POSITIONS')).not.toMatch(/balance/i)
  })

  it('gives each account its own day change and P&L (not the portfolio total repeated)', () => {
    const acc = section(brief(), 'ACCOUNTS')
    const broker = acc.split('\n').find((l) => l.startsWith('- Broker One'))
    const growth = acc.split('\n').find((l) => l.startsWith('- Horizon Portfolio'))
    expect(broker).toMatch(/today \+3,169/)
    expect(growth).toMatch(/today \+671/)
    expect(acc).toMatch(/Pension \(other\).*today n\/a/)
  })

  it('lists accounts largest first, so "the biggest account" is the first line and not a comparison the model has to make', () => {
    const names = section(brief(), 'ACCOUNTS').split('\n').slice(1).map((l) => l.match(/^- (.+?) \(/)[1])
    expect(section(brief(), 'ACCOUNTS')).toMatch(/^== ACCOUNTS \(largest first\)/)
    expect(names).toEqual(['Broker One', 'Pension', 'Horizon Portfolio', 'Crypto Wallet', 'Savings'])
  })

  it('states the smallest priced position, never the unpriced one whose value is unknown', () => {
    expect(section(brief(), 'CONCENTRATION')).toMatch(/The smallest priced position is A\.P\. Møller - Mærsk A \(MAERSK-A\.CO\) at 22,800 [A-Z]{3}, 1\.2%/)
  })

  it('reports P&L with best, worst and the positions at a loss', () => {
    const p = section(brief(), 'PROFIT AND LOSS')
    expect(p).toMatch(/Total \+266,452 [A-Z]{3} \(\+28\.95%\) over 10 of 12 positions/)
    expect(p).toMatch(/Worst: .*Mærsk A.*-1,200 [A-Z]{3} \(-5\.00%\)/)
    expect(p).toMatch(/1 position\(s\) are at a loss/)
  })

  it('ranks what moved today by money contribution', () => {
    const lines = section(brief(), 'WHAT MOVED TODAY').split('\n').slice(1)
    expect(lines[0]).toMatch(/^1\. NVIDIA Corp\. \(NVDA\) \+3,726/)
    expect(lines[1]).toMatch(/^2\. Bitcoin -3,623/)
  })

  it('shows drift from the target allocation, and says so when there is none or it is invalid', () => {
    expect(section(brief(), 'TARGET')).toMatch(/Crypto: actual 13\.1%, target 5\.0%, drift \+8\.1 pts/)
    expect(section(buildBrief({ ...context, targets: null }), 'TARGET')).toMatch(/No target allocation is set/)
    expect(section(buildBrief({ ...context, targets: { valid: false, sum: 90 } }), 'TARGET')).toMatch(/sum to 90%/)
  })

  it('reports net worth history with its caveat, or admits there is not enough', () => {
    const h = section(brief(), 'NET WORTH HISTORY')
    expect(h).toMatch(/deposit, withdrawal or edit/)
    expect(h).toMatch(/Over 1 month: \+/)
    expect(section(buildBrief({ ...context, historyPoints: [] }), 'NET WORTH HISTORY')).toMatch(/Not enough recorded history/)
  })

  it('adds the market section only when asked, and marks what the user holds', () => {
    expect(brief()).not.toMatch(/== MARKET/)
    const m = section(brief({ market: true }), 'MARKET')
    expect(m).toMatch(/NVDA \+5\.26% \(YOU HOLD THIS\)/)
    expect(m).toMatch(/TSLA -3\.10%(?! \(YOU)/)
    expect(m).toMatch(/Chipmakers rally/)
    expect(m).toMatch(/AAPL dividend 0\.25 USD \(YOU HOLD THIS\)/)
  })

  it('decides from the question whether market data is wanted (English and Danish)', () => {
    for (const q of ['what is happening in the markets?', 'any news today', 'hvad siger nyhederne', 'upcoming earnings', 'hvordan går børsen']) expect(wantsMarket(q), q).toBe(true)
    for (const q of ['what is my net worth', 'hvor meget har jeg i krypto']) expect(wantsMarket(q), q).toBe(false)
    expect(brief({ question: 'any news?' })).toMatch(/== MARKET/)
  })

  it('lists as many positions as fit and points to the holdings tool for the rest', () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ id: `h${i}`, providerId: `T${i}`, name: `Company number ${i} with a fairly long name`, assetClass: 'stock', currency: valuation.baseCurrency, quantity: 1 + i, source: 'manual', manualPrice: 100 + i }))
    const big = valueAll([{ id: 'big', name: 'Big', kind: 'brokerage', accent: '#111', balances: {}, holdings: many }], {}, { base: valuation.baseCurrency, toBase: { [valuation.baseCurrency]: 1 } })
    const b = buildBrief({ valuation: big, portfolios: [], historyPoints: [] })
    const pos = section(b, 'POSITIONS')
    expect(pos).toMatch(/\d+ of 120 shown/)
    expect(pos).toMatch(/smaller positions not listed, together .*holdings tool/)
    expect(b.length).toBeLessThan(20_000) // ~5k tokens: fits the 8192-token window with the prompt, history and answer
  })

  it('never puts a raw id twice: a coin or a snapshot whose id is its own name is shown once', () => {
    expect(nameOf({ symbol: 'bitcoin', name: 'Bitcoin' })).toBe('Bitcoin')
    expect(nameOf({ symbol: 'NVDA', name: 'NVIDIA Corp.' })).toBe('NVIDIA Corp. (NVDA)')
    expect(nameOf({ symbol: null, name: '' })).toBe('?')
  })

  it('works with no positions at all', () => {
    const empty = valueAll([{ id: 'a', name: 'Cash', kind: 'bank', accent: '#111', balances: { cash: 100 }, holdings: [] }], {}, { base: valuation.baseCurrency, toBase: { [valuation.baseCurrency]: 1 } })
    const b = buildBrief({ valuation: empty, portfolios: [], historyPoints: [] })
    expect(b).toMatch(/0 positions, 1 balances/)
    expect(b).toMatch(/No positions\./)
  })
})

describe('topicsOf: which analysis sections a question is about', () => {
  const topics = (q) => [...(topicsOf(q) ?? ['ALL'])].sort()

  it('names the topic a question is clearly about, in English and Danish', () => {
    expect(topics('How far am I from my target allocation?')).toEqual(['target'])
    expect(topics('What sectors am I most exposed to?')).toEqual(['exposure'])
    expect(topics('Hvilke sektorer er jeg eksponeret mod?')).toEqual(['exposure'])
    expect(topics('Am I too concentrated?')).toEqual(['concentration'])
    expect(topics('How has my net worth developed over the last month?')).toEqual(['history'])
    expect(topics('Hvilke af mine positioner har tabt penge, og hvor meget er det samlet?')).toEqual(['pnl'])
  })

  it('a question about several things gets several sections', () => {
    expect(topics('What is my profit and how far am I from my target?')).toEqual(['pnl', 'target'])
  })

  it('advice ("should I sell X?") gets the three sections its facts come from', () => {
    expect(topics('Should I sell my Apple shares?')).toEqual(['concentration', 'moved', 'pnl'])
    expect(topics('skal jeg sælge min Mærsk?')).toEqual(['concentration', 'moved', 'pnl'])
  })

  it('a question that names no topic, or an empty one, gets everything - pruning is never the reason for "not in your data"', () => {
    expect(topics('What is my net worth?')).toEqual(['ALL'])
    expect(topics('how am I doing')).toEqual(['ALL'])
    expect(topics('')).toEqual(['ALL'])
    expect(topics(undefined)).toEqual(['ALL'])
  })

  it('matches whole words only ("sectors" must not trigger on "sect", "top" not on "stop")', () => {
    expect(topics('please stop')).toEqual(['ALL'])
    expect(topics('my desktop backup')).toEqual(['ALL'])
  })
})

describe('buildBrief: only the sections the question is about', () => {
  const titles = (text) => text.split('\n\n').map((s) => s.split('\n')[0].replace(/ \(.*$/, '').replace(/ ==$/, ''))
  const core = ['== OVERVIEW', '== DATA QUALITY', '== ALLOCATION BY ASSET CLASS', '== ACCOUNTS', '== POSITIONS', '== BALANCES']

  it('with no question, or one that names no topic, every section is there (unchanged from before)', () => {
    for (const text of [brief(), brief({ question: 'What is my net worth?' })]) {
      for (const t of ['== PROFIT AND LOSS', '== CONCENTRATION AND EXPOSURE', '== NET WORTH HISTORY', '== TARGET ALLOCATION', '== EXPOSURE: WHAT THE DATA CAN AND CANNOT SAY', '== WHAT MOVED TODAY']) expect(text).toContain(t)
    }
  })

  it('a profit question drops the sections it does not need, and keeps the core and the one it does', () => {
    const text = brief({ question: 'What is my total profit or loss?' })
    const t = titles(text)
    expect(t).toContain('== PROFIT AND LOSS SINCE PURCHASE')
    for (const c of core) expect(t.some((x) => x.startsWith(c))).toBe(true)
    for (const gone of ['== CONCENTRATION AND EXPOSURE', '== NET WORTH HISTORY', '== TARGET ALLOCATION', '== WHAT MOVED TODAY', '== EXPOSURE: WHAT THE DATA CAN AND CANNOT SAY']) expect(t.some((x) => x.startsWith(gone))).toBe(false)
    expect(text.length).toBeLessThan(brief().length * 0.85) // and the prompt is measurably smaller
  })

  it('a sector question keeps the "cannot say" section (the model must say the split is not in the data) but not the P&L', () => {
    const text = brief({ question: 'What sectors am I exposed to?' })
    expect(text).toContain('== EXPOSURE: WHAT THE DATA CAN AND CANNOT SAY')
    expect(text).toContain('Sector (technology, healthcare, energy ...): NOT in the data')
    expect(text).not.toContain('== PROFIT AND LOSS')
  })

  it('a concentration question keeps the rule check the verdict comes from', () => {
    expect(brief({ question: 'Am I too concentrated? Give me your honest read.' })).toMatch(/Rule check \(general rules of thumb/)
  })
})
