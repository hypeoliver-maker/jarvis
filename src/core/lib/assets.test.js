import { describe, expect, it } from 'vitest'
import { breakdownGroups, buildAssetRows, filterRows, resolveAccount, sortRows, summarizeRows } from './assets.js'
import { valueAll } from './valuation.js'

const rates = { base: 'USD', toBase: { USD: 1, EUR: 2 } }
const bal = (o = {}) => ({ stock: 0, etf: 0, crypto: 0, cash: 0, ...o })
const pos = (id, providerId, assetClass, quantity, extra = {}) => ({ id, providerId, name: providerId, assetClass, currency: 'USD', quantity, source: 'yahoo', ...extra })

const portfolios = [
  { id: 'fidelity', name: 'Fidelity', kind: 'brokerage', accent: '#111111', balances: bal({ cash: 100 }), holdings: [pos('a', 'NVDA', 'stock', 10, { avgCost: 80 }), pos('b', 'VOO', 'etf', 2), pos('c', 'GONE', 'stock', 5)] },
  { id: 'coinbase', name: 'Coinbase', kind: 'crypto', accent: '#222222', balances: bal({ crypto: 500 }), holdings: [] },
]
const quotes = {
  'yahoo:NVDA': { price: 100, prevClose: 90, currency: 'USD' }, // value 1000, day +100, pnl +200
  'yahoo:VOO': { price: 50, prevClose: 50, currency: 'USD' }, // value 100, flat
}
const valuation = valueAll(portfolios, quotes, rates)
const rows = buildAssetRows(valuation)

describe('buildAssetRows', () => {
  it('lists positions and non-zero balances, and adds up to the net worth', () => {
    expect(rows.map((r) => r.id)).toEqual(['fidelity:a', 'fidelity:b', 'fidelity:c', 'fidelity:balance:cash', 'coinbase:balance:crypto'])
    expect(rows.reduce((s, r) => s + r.value, 0)).toBe(valuation.netWorth)
    expect(valuation.netWorth).toBe(1700)
  })

  it('carries the account, price status and day change of each row', () => {
    const nvda = rows.find((r) => r.symbol === 'NVDA')
    expect(nvda).toMatchObject({ kind: 'position', account: 'Fidelity', accent: '#111111', value: 1000, priced: true, live: true, dayChange: 100, pnl: 200 })
    expect(nvda.dayChangePct).toBeCloseTo(100 / 90 - 1)
    const gone = rows.find((r) => r.symbol === 'GONE')
    expect(gone).toMatchObject({ priced: false, live: false, value: 0, price: null })
  })

  it('shows typed balances as rows with no day change', () => {
    expect(rows.find((r) => r.id === 'coinbase:balance:crypto')).toMatchObject({ kind: 'balance', name: 'Crypto balance', symbol: null, value: 500, live: false, dayChangePct: null, account: 'Coinbase' })
  })

  it('copes with no valuation', () => {
    expect(buildAssetRows(null)).toEqual([])
    expect(buildAssetRows(valueAll([], {}, rates))).toEqual([])
  })
})

describe('filterRows / resolveAccount', () => {
  it('filters by account and asset class together', () => {
    expect(filterRows(rows, { account: 'fidelity', assetClass: 'stock' }).map((r) => r.symbol)).toEqual(['NVDA', 'GONE'])
    expect(filterRows(rows, { account: 'coinbase' })).toHaveLength(1)
    expect(filterRows(rows, {})).toHaveLength(rows.length)
  })

  it('falls back to "all" when the remembered account no longer exists', () => {
    expect(resolveAccount('fidelity', portfolios)).toBe('fidelity')
    expect(resolveAccount('deleted-account', portfolios)).toBe('all')
    expect(resolveAccount('all', portfolios)).toBe('all')
  })
})

describe('sortRows', () => {
  it('sorts by value either way without touching the input', () => {
    const before = rows.map((r) => r.id)
    expect(sortRows(rows, { sort: 'value', dir: 'desc' })[0].symbol).toBe('NVDA')
    expect(sortRows(rows, { sort: 'value', dir: 'asc' })[0].value).toBe(0)
    expect(rows.map((r) => r.id)).toEqual(before)
  })

  it('sorts text columns alphabetically', () => {
    expect(sortRows(rows, { sort: 'name', dir: 'asc' }).filter((r) => r.symbol).map((r) => r.symbol)).toEqual(['GONE', 'NVDA', 'VOO'])
    expect(sortRows(rows, { sort: 'account', dir: 'asc' })[0].account).toBe('Coinbase')
  })

  it('puts rows with nothing to sort on (no day change, no cost basis) last in both directions', () => {
    for (const dir of ['asc', 'desc']) {
      const byDay = sortRows(rows, { sort: 'day', dir })
      expect(byDay.slice(0, 2).every((r) => r.dayChangePct != null)).toBe(true)
      expect(byDay.slice(2).every((r) => r.dayChangePct == null)).toBe(true)
    }
    expect(sortRows(rows, { sort: 'pnl', dir: 'asc' })[0].symbol).toBe('NVDA') // the only row with a cost basis
  })

  it('does not rank a manually priced holding among the live ones by day change', () => {
    const withManual = buildAssetRows(valueAll([{ ...portfolios[0], holdings: [pos('m', 'MANUALCO', 'stock', 100, { source: 'manual', manualPrice: 12.5 }), ...portfolios[0].holdings] }], quotes, rates))
    const manual = withManual.find((r) => r.symbol === 'MANUALCO')
    expect(manual).toMatchObject({ live: false, dayChangePct: 0 }) // the data carries a 0% placeholder...
    for (const dir of ['asc', 'desc']) {
      const order = sortRows(withManual, { sort: 'day', dir }).map((r) => r.symbol)
      expect(order.indexOf('MANUALCO')).toBeGreaterThan(order.indexOf('VOO')) // ...but it sorts with the rows that have none
      expect(order.indexOf('MANUALCO')).toBeGreaterThan(order.indexOf('NVDA'))
    }
  })
})

describe('summarizeRows', () => {
  it('totals value and the day change of live rows only', () => {
    const s = summarizeRows(rows)
    expect(s).toMatchObject({ count: 5, value: 1700, dayChange: 100 })
    expect(s.dayChangePct).toBeCloseTo(100 / 1000) // 100 on a previous value of 1100 - 100 = 1000
  })

  it('has no day percentage when nothing is live', () => {
    expect(summarizeRows(rows.filter((r) => r.kind === 'balance')).dayChangePct).toBeNull()
    expect(summarizeRows([])).toMatchObject({ count: 0, value: 0, dayChangePct: null })
  })
})

describe('breakdownGroups', () => {
  it('groups by asset class, largest first, with weights adding up to 1', () => {
    const g = breakdownGroups(rows, 'class')
    expect(g.map((x) => x.id)).toEqual(['stock', 'crypto', 'cash', 'etf']) // cash and ETFs tie at 100: alphabetical
    expect(g.map((x) => x.value)).toEqual([1000, 500, 100, 100])
    expect(g.reduce((s, x) => s + x.weight, 0)).toBeCloseTo(1)
    expect(g[0]).toMatchObject({ label: 'Stocks', count: 2 })
  })

  it('groups by account using the account colour, and leaves out empty groups', () => {
    const g = breakdownGroups(rows, 'account')
    expect(g.map((x) => [x.label, x.value, x.color])).toEqual([['Fidelity', 1200, '#111111'], ['Coinbase', 500, '#222222']])
    expect(breakdownGroups(filterRows(rows, { account: 'coinbase' }), 'class').map((x) => x.id)).toEqual(['crypto'])
  })

  it('groups by holding, skipping unpriced ones, and folds the tail into "Other"', () => {
    expect(breakdownGroups(rows, 'holding').map((x) => x.label)).toEqual(['NVDA', 'Crypto balance · Coinbase', 'Cash balance · Fidelity', 'VOO'])
    const many = Array.from({ length: 15 }, (_, i) => ({ ...rows[0], id: `x:${i}`, symbol: `S${i}`, value: 100 - i }))
    const g = breakdownGroups(many, 'holding')
    expect(g).toHaveLength(11)
    expect(g[10]).toMatchObject({ id: 'other', label: 'Other (5)', count: 5 })
    expect(g.reduce((s, x) => s + x.value, 0)).toBe(many.reduce((s, r) => s + r.value, 0))
    expect(new Set(g.map((x) => x.color)).size).toBeGreaterThan(5) // every slice has a colour
  })

  it('is empty for an empty list', () => {
    expect(breakdownGroups([], 'class')).toEqual([])
  })
})
