import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { configureFormat } from '../lib/format.js'
import { context, valuation } from '../../testing/aiFixture.js'
import { calc, resolveTarget, runTool, TOOL_NAMES } from './tools.js'

beforeAll(() => configureFormat({ locale: 'en-US', currency: valuation.baseCurrency }))
afterAll(() => configureFormat({ locale: 'en-US' }))

describe('calc', () => {
  it.each([
    ['2 + 3 * 4', 14],
    ['(2 + 3) * 4', 20],
    ['10 / 4', 2.5],
    ['-3 + 5', 2],
    ['30%', 0.3],
    ['200 * 30%', 60],
    ['(1000000 + 50000) / (2000000 + 50000) * 100', (1050000 / 2050000) * 100],
    ['2 × 3 ÷ 4', 1.5],
    ['1,234.5 + 0.5', 1235],
  ])('%s = %s', (expr, want) => expect(calc(expr)).toBeCloseTo(want, 9))

  it('reads numbers the way the locale writes them', () => {
    configureFormat({ locale: 'de-DE' }) // "." groups thousands, "," is the decimal point
    expect(calc('1.234 + 1')).toBe(1235)
    expect(calc('0,5 * 4')).toBe(2)
    expect(calc('1.234,5 * 2')).toBe(2469)
    configureFormat({ locale: 'en-US' })
    expect(calc('1.234 * 2')).toBeCloseTo(2.468, 9) // here "." is a decimal point
  })

  it.each(['', 'abc', 'process.exit(1)', '1 +', '(1 + 2', '2 ** 3', 'Broker One / 5', '1; 2', '`1`', '1 / 0', 'x'.repeat(300)])('rejects %j instead of evaluating it', (expr) => {
    expect(() => calc(expr)).toThrow()
  })
})

describe('resolveTarget', () => {
  it('finds an asset class, in English or Danish', () => {
    expect(resolveTarget('crypto', context)).toMatchObject({ kind: 'class', label: 'Crypto' })
    expect(resolveTarget('etf', context).rows.every((r) => r.assetClass === 'etf')).toBe(true)
    expect(resolveTarget('aktier', context)).toMatchObject({ kind: 'class', label: 'Stocks' })
  })

  it('finds an account by its name, whole or part', () => {
    expect(resolveTarget('Horizon Portfolio', context)).toMatchObject({ kind: 'account', label: 'Horizon Portfolio' })
    expect(resolveTarget('horizon', context)).toMatchObject({ kind: 'account', label: 'Horizon Portfolio' })
  })

  it('lets an account named in full beat an asset-class word', () => {
    expect(resolveTarget('Crypto Wallet', context)).toMatchObject({ kind: 'account', label: 'Crypto Wallet' })
  })

  it('finds a holding by symbol or name, and the whole portfolio', () => {
    expect(resolveTarget('NVDA', context)).toMatchObject({ kind: 'holding' })
    expect(resolveTarget('nvidia', context).rows).toHaveLength(1)
    expect(resolveTarget('all', context)).toMatchObject({ kind: 'all' })
  })

  it('returns null for something that is not there rather than guessing', () => {
    expect(resolveTarget('tesla', context)).toBeNull()
    expect(resolveTarget('', context)).toBeNull()
  })
})

describe('runTool: scenario', () => {
  const nw = valuation.netWorth
  const crypto = valuation.allocation.find((a) => a.assetClass === 'crypto').value

  it('applies the percentage exactly and shows the new net worth', () => {
    const out = runTool({ tool: 'scenario', target: 'crypto', change_pct: -30 }, context)
    expect(out).toContain('Crypto (currently 245,295')
    expect(out).toContain('falls by 73,589')
    expect(out).toContain(`net worth would be ${Math.round(nw - crypto * 0.3).toLocaleString('en-US')}`)
    expect(out).toContain('(-3.93%)')
  })

  it('handles a rise, an account, and a single holding', () => {
    expect(runTool({ tool: 'scenario', target: 'Savings', change_pct: 10 }, context)).toMatch(/rises by 15,000/)
    expect(runTool({ tool: 'scenario', target: 'AAPL', change_pct: -50 }, context)).toMatch(/falls by 31,464/)
  })

  it('says what it could not find and lists the known names instead of guessing', () => {
    const out = runTool({ tool: 'scenario', target: 'Tesla', change_pct: -10 }, context)
    expect(out).toMatch(/nothing matches "Tesla"/)
    expect(out).toMatch(/Accounts: Broker One, Horizon Portfolio/)
    expect(runTool({ tool: 'scenario', target: 'crypto' }, context)).toMatch(/needs a percentage/)
    expect(runTool({ tool: 'scenario', target: 'crypto', change_pct: 5000 }, context)).toMatch(/needs a percentage/)
  })

  it('notes positions that have no price and so were not included', () => {
    expect(runTool({ tool: 'scenario', target: 'Horizon Portfolio', change_pct: -10 }, context)).toMatch(/Not included \(no price\): Nord\.Shipping Grp/)
  })
})

describe('runTool: deposit ("what if I add ...")', () => {
  const nw = valuation.netWorth
  const crypto = valuation.allocation.find((a) => a.assetClass === 'crypto').value

  it('adds to both the part and the whole, which a hand-written formula forgets', () => {
    const out = runTool({ tool: 'deposit', target: 'crypto', amount: 100_000 }, context)
    const share = (((crypto + 100_000) / (nw + 100_000)) * 100).toFixed(1)
    expect(share).toBe('17.5') // not 18.5%: the whole grows too
    expect(out).toContain(`Adding 100,000 ${valuation.baseCurrency} to Crypto`)
    expect(out).toContain(`(${share}% of a new net worth of ${Math.round(nw + 100_000).toLocaleString('en-US')}`)
  })

  it('shows the split by asset class afterwards, adding only to the target class', () => {
    const out = runTool({ tool: 'deposit', target: 'crypto', amount: 100_000 }, context)
    expect(out).toMatch(/Split by asset class afterwards: Stocks 16\.5%, ETFs 56\.0%, Crypto 17\.5%, Cash 9\.9%\./)
  })

  it('handles a withdrawal, and refuses to take out more than is there', () => {
    expect(runTool({ tool: 'deposit', target: 'Savings', amount: -50_000 }, context)).toMatch(/^Withdrawing 50,000 [A-Z]{3} from Savings: it goes from 150,000/)
    expect(runTool({ tool: 'deposit', target: 'Savings', amount: -500_000 }, context)).toMatch(/cannot be withdrawn/)
  })

  it('asks for what it is missing instead of guessing', () => {
    expect(runTool({ tool: 'deposit', target: 'crypto' }, context)).toMatch(/needs an amount/)
    expect(runTool({ tool: 'deposit', target: 'crypto', amount: 0 }, context)).toMatch(/needs an amount/)
    expect(runTool({ tool: 'deposit', target: 'Tesla', amount: 5 }, context)).toMatch(/nothing matches "Tesla"/)
  })
})

describe('runTool: holdings, calc, market', () => {
  it('lists an account in full with each row\'s figures and warnings', () => {
    const out = runTool({ tool: 'holdings', target: 'Horizon Portfolio' }, context)
    expect(out).toMatch(/^Holdings in Horizon Portfolio: 4 rows/)
    expect(out).toMatch(/Vanguard FTSE All-World UCITS ETF \(VWCE\.DE\)/)
    expect(out).toMatch(/Nord\.Shipping Grp.*NO PRICE/)
  })

  it('ranks by the sort asked for, so "best" and "worst" are worked out here and not by the model', () => {
    const rowsOf = (out) => out.split('\n').slice(1).filter((l) => /^\d+\. /.test(l)).map((l) => l.split(' | ')[0].replace(/^\d+\. /, ''))
    const best = runTool({ tool: 'holdings', target: 'etf', sort: 'pnl', order: 'high' }, context)
    expect(best).toMatch(/Sorted by profit or loss since purchase in %, highest first/)
    expect(rowsOf(best)[0]).toMatch(/^Vanguard FTSE All-World UCITS ETF/) // +31% beats the S&P 500 fund's +20%, although the fund made more money
    const worst = runTool({ tool: 'holdings', target: 'etf', sort: 'pnl', order: 'low' }, context)
    expect(rowsOf(worst)[0]).toMatch(/^iShares Core MSCI Europe/) // the lowest return among ETFs with a cost basis
    expect(runTool({ tool: 'holdings', target: 'crypto', sort: 'day', order: 'low' }, context)).toMatch(/Sorted by today's move in %, lowest first[^]*\n1\. Bitcoin/)
  })

  it('never calls a position with no price the "smallest": its value is unknown, so it is listed last', () => {
    const lows = runTool({ tool: 'holdings', target: 'all', sort: 'value', order: 'low' }, context).split('\n').filter((l) => /^\d+\. /.test(l))
    expect(lows.at(-1)).toMatch(/Nord\.Shipping Grp.*NO PRICE/)
    expect(lows[0]).not.toMatch(/Nord\.Shipping/)
    const highs = runTool({ tool: 'holdings', target: 'all', sort: 'value', order: 'high' }, context).split('\n').filter((l) => /^\d+\. /.test(l))
    expect(highs.at(-1)).toMatch(/Nord\.Shipping Grp/)
  })

  it('falls back to size, largest first, for an unknown sort', () => {
    expect(runTool({ tool: 'holdings', target: 'etf', sort: 'colour' }, context)).toMatch(/Sorted by value, highest first/)
  })

  it('gives the facts a portfolio summary is built from', () => {
    const out = runTool({ tool: 'overview' }, context)
    expect(out).toMatch(/^Overview facts/)
    expect(out).toMatch(/Net worth 1,870,187 [A-Z]{3} across 5 accounts and 12 positions/)
    expect(out).toMatch(/Split by asset class: Stocks 17\.4%, ETFs 59\.0%, Crypto 13\.1%, Cash 10\.4%/)
    expect(out).toMatch(/Largest position: iShares Core S&P 500 UCITS ETF USD \(Acc\) \(SXR8\.DE\), 18\.3%/)
    expect(out).toMatch(/Today: \+1,597 [A-Z]{3} \(\+0\.14%\), biggest mover NVIDIA Corp\. \(NVDA\) \+3,726/)
    expect(out).toMatch(/Caveat: 1 position\(s\) have no price/)
  })

  it('lists every data problem, numbered, for a question about data quality', () => {
    const out = runTool({ tool: 'quality' }, context)
    const lines = out.split('\n')
    expect(lines[0]).toBe('Price status and data problems (only LIVE is a live market price):')
    expect(lines[1]).toMatch(/^1\) Verdict: NOT all prices are live\. 10 of 12 positions have a LIVE market price\. The 2 that do not: Brightwater.*\[IMPORTED file .*\]; Nord\.Shipping Grp.*\[NO PRICE\]/)
    expect(out).toMatch(/\d\) IMPORTED or typed prices, NOT live.*Brightwater.*from a file dated/)
    expect(out).toMatch(/\d\) NO PRICE though a ticker exists.*Nord\.Shipping Grp/)
    expect(lines.length).toBeGreaterThanOrEqual(6)
  })

  it('runs a calculation and formats the result', () => {
    expect(runTool({ tool: 'calc', expression: '(1000 + 500) / 3' }, context)).toBe('Calculation: (1000 + 500) / 3 = 500')
  })

  it('drops a calculation it cannot evaluate instead of showing the model an error to echo', () => {
    expect(runTool({ tool: 'calc', expression: 'Broker One / 5' }, context)).toBe('')
  })

  it('has nothing to compute for "market" (the brief carries that data) or an unknown tool', () => {
    expect(runTool({ tool: 'market' }, context)).toBe('')
    expect(runTool({ tool: 'rm -rf' }, context)).toBe('')
    expect(runTool(null, context)).toBe('')
    expect(TOOL_NAMES).toEqual(['scenario', 'deposit', 'calc', 'holdings', 'market', 'quality', 'overview', 'exposure', 'unusual'])
  })
})
