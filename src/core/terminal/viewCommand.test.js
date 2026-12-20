import { describe, expect, it, vi } from 'vitest'
import { detectIntent, runCommand } from './commands.js'
import { findAccount, parseViewCommand } from './viewCommand.js'

const accounts = [
  { id: 'harbor-bank', name: 'Harbor Bank' },
  { id: 'summit-bank', name: 'Summit Bank' },
  { id: 'roth-ira', name: 'Roth IRA' },
  { id: 'roth', name: 'Roth' },
  { id: 'coinbase', name: 'Coinbase' },
]
const parse = (text) => parseViewCommand(text, accounts)

describe('view requests are recognised, with or without filler', () => {
  it.each(['chart', 'show chart', 'show me the chart', 'graph', 'portfolio chart', 'switch to table', 'open the breakdown', 'table', 'holdings', 'my positions', 'go to details', 'vis diagram'])('"%s"', (text) => {
    expect(detectIntent(text)).toBe('view')
  })

  it('leaves the existing commands alone', () => {
    expect(detectIntent('show market movers')).toBe('movers')
    expect(detectIntent('what is my net worth?')).toBe('networth')
    expect(detectIntent('allocation')).toBe('allocation')
    expect(detectIntent('refresh')).toBe('refresh')
    expect(detectIntent('edit harbor')).toBe('edit')
    expect(detectIntent('show news')).toBe('news')
    expect(detectIntent('what does the table say')).toBeNull()
  })
})

describe('chart', () => {
  it('switches to the chart, optionally with a range', () => {
    expect(parse('chart')).toMatchObject({ patch: { center: 'chart' } })
    expect(parse('chart').patch.chartRange).toBeUndefined()
    expect(parse('chart 1w').patch).toEqual({ center: 'chart', chartRange: '1W' })
    expect(parse('show me the graph for the last month').patch.chartRange).toBe('1M')
    expect(parse('chart all').patch.chartRange).toBe('ALL')
    expect(parse('chart year').summary).toBe('Showing the chart (1Y).')
  })
})

describe('breakdown', () => {
  it('switches to the breakdown and understands the grouping', () => {
    expect(parse('breakdown').patch).toEqual({ center: 'breakdown' })
    expect(parse('breakdown by account').patch).toEqual({ center: 'breakdown', breakdown: { by: 'account' } })
    expect(parse('breakdown by asset class').patch.breakdown.by).toBe('class')
    expect(parse('show the breakdown by holding').patch.breakdown.by).toBe('holding')
    expect(parse('details by portfolio').patch.breakdown.by).toBe('account')
  })
})

describe('table', () => {
  it('switches to the table', () => {
    expect(parse('table').patch).toEqual({ center: 'table' })
    expect(parse('show me my holdings').patch).toEqual({ center: 'table' })
  })

  it('filters by account, matching a word of the name', () => {
    expect(parse('table harbor').patch).toEqual({ center: 'table', table: { account: 'harbor-bank' } })
    expect(parse('table for Coinbase').patch.table.account).toBe('coinbase')
    expect(parse('table harbor').summary).toBe('Showing the holdings table: account Harbor Bank.')
  })

  it('prefers the longest account name and refuses to guess between equal ones', () => {
    expect(parse('table roth ira').patch.table.account).toBe('roth-ira')
    expect(parse('table roth').patch.table.account).toBe('roth')
    expect(parse('table bank').patch).toEqual({ center: 'table' }) // Harbor Bank or Summit Bank?
  })

  it('filters by asset class', () => {
    expect(parse('table crypto').patch.table).toEqual({ assetClass: 'crypto' })
    expect(parse('holdings etfs').patch.table.assetClass).toBe('etf')
    expect(parse('table harbor stocks').patch.table).toEqual({ account: 'harbor-bank', assetClass: 'stock' })
  })

  it('sorts, with the natural direction unless one is given', () => {
    expect(parse('table sorted by day').patch.table).toEqual({ sort: 'day', dir: 'desc' })
    expect(parse('table sort by name').patch.table).toEqual({ sort: 'name', dir: 'asc' })
    expect(parse('table by value ascending').patch.table).toEqual({ sort: 'value', dir: 'asc' })
    expect(parse('table sorted by pnl lowest first').patch.table).toEqual({ sort: 'pnl', dir: 'asc' })
    expect(parse('table crypto sorted by day').patch.table).toEqual({ assetClass: 'crypto', sort: 'day', dir: 'desc' })
    expect(parse('table asc').patch.table).toEqual({ dir: 'asc' })
  })

  it('clears the filters on "all"', () => {
    expect(parse('table all').patch.table).toEqual({ account: 'all', assetClass: 'all' })
    expect(parse('table all').summary).toContain('filters cleared')
  })
})

describe('findAccount', () => {
  it('matches whole words only', () => {
    expect(findAccount('the harborside', accounts)).toBeNull()
    expect(findAccount('coin', accounts)).toBeNull()
    expect(findAccount('coinbase please', accounts)?.portfolio.id).toBe('coinbase')
  })
})

describe('runCommand: view', () => {
  it('applies the patch and confirms what it did', () => {
    const applyView = vi.fn()
    const result = runCommand('show me the table sorted by day', { portfolios: accounts, actions: { applyView } })
    expect(applyView).toHaveBeenCalledWith({ center: 'table', table: { sort: 'day', dir: 'desc' } })
    expect(result.lines[0]).toMatchObject({ tone: 'arc', text: 'Showing the holdings table: sorted by day (high to low).' })
  })

  it('"allocation" still prints the split rather than switching view', () => {
    const applyView = vi.fn()
    runCommand('allocation', { portfolios: accounts, valuation: { netWorth: 0 }, actions: { applyView } })
    expect(applyView).not.toHaveBeenCalled()
  })
})
