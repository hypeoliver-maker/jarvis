import { describe, expect, it } from 'vitest'
import { hydrateState, initialState, LEGACY_PROFILE, portfolioReducer } from './portfolioReducer.js'
import { sanitizeAccount, sanitizeHolding, sanitizePortfolios, sanitizeProfile } from './sanitize.js'

const get = (s, id) => s.portfolios.find((p) => p.id === id)
const ACCOUNTS = [{ name: 'Fidelity', kind: 'brokerage' }, { name: 'Roth IRA', kind: 'retirement' }, { name: 'Coinbase', kind: 'crypto' }]
const setup = (over = {}) => portfolioReducer(initialState(), { type: 'setup/complete', baseCurrency: 'USD', locale: 'en-US', accounts: ACCOUNTS, ...over })

describe('initial state', () => {
  it('assumes nothing about the user: no accounts, not configured, a neutral USD / en-US profile', () => {
    const s = initialState()
    expect(s).toEqual({ configured: false, baseCurrency: 'USD', locale: 'en-US', portfolios: [] })
  })
})

describe('setup', () => {
  it('turns the wizard answers into accounts with unique ids, zero balances and no positions', () => {
    const s = setup({ baseCurrency: 'EUR', locale: 'de-DE' })
    expect(s).toMatchObject({ configured: true, baseCurrency: 'EUR', locale: 'de-DE' })
    expect(s.portfolios.map((p) => [p.id, p.name, p.kind])).toEqual([['fidelity', 'Fidelity', 'brokerage'], ['roth-ira', 'Roth IRA', 'retirement'], ['coinbase', 'Coinbase', 'crypto']])
    for (const p of s.portfolios) {
      expect(p.balances).toEqual({ stock: 0, etf: 0, crypto: 0, cash: 0 })
      expect(p.holdings).toEqual([])
      expect(p.accent).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('keeps ids unique when names collide, and falls back to sane defaults for junk input', () => {
    const s = setup({ baseCurrency: 'XXX', locale: 'not a locale', accounts: [{ name: 'Main' }, { name: 'Main' }, { name: '  ', kind: 'weird' }] })
    expect(s.baseCurrency).toBe('USD')
    expect(s.locale).toBe('en-US')
    expect(s.portfolios.map((p) => p.id)).toEqual(['main', 'main-2', 'account-3'])
    expect(s.portfolios[2]).toMatchObject({ name: 'Account 3', kind: 'other' })
  })

  it('ignores a setup with no accounts (the wizard requires at least one)', () => {
    const before = initialState()
    expect(portfolioReducer(before, { type: 'setup/complete', baseCurrency: 'GBP', accounts: [] })).toBe(before)
  })

  it('suggests the locale of the chosen currency when none is given', () => {
    expect(sanitizeProfile({ baseCurrency: 'DKK' }).locale).toBe('da-DK')
    expect(sanitizeProfile({ baseCurrency: 'JPY' }).locale).toBe('ja-JP')
  })
})

describe('accounts', () => {
  it('adds, renames/restyles and removes accounts without touching the others', () => {
    let s = setup()
    s = portfolioReducer(s, { type: 'portfolio/save', portfolioId: 'fidelity', balances: { cash: 50 }, holdings: [] })
    s = portfolioReducer(s, { type: 'account/add', account: { name: 'Savings', kind: 'bank' } })
    expect(s.portfolios.map((p) => p.id)).toEqual(['fidelity', 'roth-ira', 'coinbase', 'savings'])
    s = portfolioReducer(s, { type: 'account/update', id: 'fidelity', patch: { name: 'Fidelity Taxable', accent: '#123456', id: 'hijack', balances: { cash: 999 } } })
    expect(get(s, 'fidelity')).toMatchObject({ id: 'fidelity', name: 'Fidelity Taxable', accent: '#123456', balances: { cash: 50, stock: 0, etf: 0, crypto: 0 } })
    s = portfolioReducer(s, { type: 'account/remove', id: 'savings' })
    expect(s.portfolios.map((p) => p.id)).toEqual(['fidelity', 'roth-ira', 'coinbase'])
  })

  it('never removes the last account, and caps the number of accounts', () => {
    let s = setup({ accounts: [{ name: 'Only' }] })
    expect(portfolioReducer(s, { type: 'account/remove', id: 'only' })).toBe(s)
    for (let i = 0; i < 20; i++) s = portfolioReducer(s, { type: 'account/add', account: { name: `A${i}` } })
    expect(s.portfolios).toHaveLength(12)
  })
})

describe('portfolioReducer', () => {
  it('saves balances and positions for one portfolio only', () => {
    const before = setup()
    const s = portfolioReducer(before, {
      type: 'portfolio/save',
      portfolioId: 'roth-ira',
      balances: { stock: 1000, etf: 2000, crypto: 0, cash: 300 },
      holdings: [{ id: 'h', providerId: 'nvda', assetClass: 'stock', source: 'yahoo', currency: 'USD', quantity: 3 }],
    })
    expect(get(s, 'roth-ira').balances).toEqual({ stock: 1000, etf: 2000, crypto: 0, cash: 300 })
    expect(get(s, 'roth-ira').holdings[0]).toMatchObject({ providerId: 'NVDA', quantity: 3 }) // ticker normalised
    expect(get(s, 'coinbase')).toEqual(get(before, 'coinbase'))
  })

  it('a position without a valid currency gets the user\'s base currency, not a built-in one', () => {
    const s = setup({ baseCurrency: 'SEK' })
    const saved = portfolioReducer(s, { type: 'portfolio/save', portfolioId: 'fidelity', balances: {}, holdings: [{ providerId: 'x.st', quantity: 1, currency: 'nope' }] })
    expect(get(saved, 'fidelity').holdings[0].currency).toBe('SEK')
  })

  it('rejects negative / NaN balances by zeroing them', () => {
    const s = portfolioReducer(setup(), { type: 'portfolio/save', portfolioId: 'coinbase', balances: { stock: -5, etf: NaN, crypto: 10, cash: '7' }, holdings: [] })
    expect(get(s, 'coinbase').balances).toEqual({ stock: 0, etf: 0, crypto: 10, cash: 0 })
  })

  it('does not mutate previous state', () => {
    const before = setup()
    const snap = JSON.stringify(before)
    portfolioReducer(before, { type: 'portfolio/save', portfolioId: 'coinbase', balances: { crypto: 1 }, holdings: [] })
    portfolioReducer(before, { type: 'account/add', account: { name: 'X' } })
    expect(JSON.stringify(before)).toBe(snap)
  })

  it('"clear" empties balances and positions but keeps the accounts; "reset" goes back to the setup wizard', () => {
    const edited = portfolioReducer(setup(), { type: 'portfolio/save', portfolioId: 'fidelity', balances: { cash: 99 }, holdings: [] })
    const cleared = portfolioReducer(edited, { type: 'portfolio/clear' })
    expect(get(cleared, 'fidelity').balances.cash).toBe(0)
    expect(cleared.portfolios).toHaveLength(3)
    expect(portfolioReducer(edited, { type: 'reset' })).toEqual(initialState())
  })

  it('changing the profile keeps the data (amounts are not converted) and validates the values', () => {
    const edited = portfolioReducer(setup(), { type: 'portfolio/save', portfolioId: 'fidelity', balances: { cash: 99 }, holdings: [] })
    const s = portfolioReducer(edited, { type: 'profile/update', patch: { baseCurrency: 'GBP', locale: 'en-GB' } })
    expect(s).toMatchObject({ baseCurrency: 'GBP', locale: 'en-GB' })
    expect(get(s, 'fidelity').balances.cash).toBe(99)
    expect(portfolioReducer(s, { type: 'profile/update', patch: { baseCurrency: 'nope' } }).baseCurrency).toBe('USD')
  })

  it('a JSON backup replaces everything; an empty one is ignored', () => {
    const s = portfolioReducer(setup(), { type: 'state/replace', baseCurrency: 'CAD', portfolios: [{ id: 'tfsa', name: 'TFSA', kind: 'retirement', balances: { cash: 5 } }] })
    expect(s).toMatchObject({ configured: true, baseCurrency: 'CAD' })
    expect(s.portfolios.map((p) => p.id)).toEqual(['tfsa'])
    expect(portfolioReducer(s, { type: 'state/replace', portfolios: [] })).toBe(s)
  })
})

describe('hydrateState (storage migration)', () => {
  it('migrates state saved before profiles existed: same accounts and data, DKK / da-DK as they always were', () => {
    const legacy = { portfolios: [{ id: 'danske', name: 'Danske Everyday', kind: 'bank', note: 'Everyday', accent: '#38e1ff', balances: { cash: 100 }, holdings: [] }, { id: 'nordnet-savings', name: 'Nordnet Savings', kind: 'ask', balances: {}, holdings: [] }] }
    const s = hydrateState(legacy)
    expect(s).toMatchObject({ configured: true, ...LEGACY_PROFILE })
    expect(get(s, 'danske')).toMatchObject({ name: 'Danske Everyday', balances: { cash: 100 } })
    expect(get(s, 'nordnet-savings').kind).toBe('brokerage') // legacy kinds are mapped
  })

  it('round-trips new state, and treats missing / broken / unconfigured saves as a first run', () => {
    const s = setup({ baseCurrency: 'EUR', locale: 'fr-FR' })
    expect(hydrateState(JSON.parse(JSON.stringify(s)))).toEqual(s)
    expect(hydrateState(null)).toEqual(initialState())
    expect(hydrateState('garbage')).toEqual(initialState())
    expect(hydrateState({ portfolios: [] })).toEqual(initialState())
    expect(hydrateState({ configured: false, portfolios: [{ name: 'x' }] })).toEqual(initialState())
  })
})

describe('sanitize', () => {
  it('imports partial / hostile data safely: any list of accounts, no invented ones', () => {
    const out = sanitizePortfolios([{ id: 'saxo', balances: { etf: 5 }, holdings: [null, { providerId: '' }, 'x'] }, { id: '../evil', name: 'Evil', balances: { cash: 1e9 } }, null, 'x'])
    expect(out).toHaveLength(2)
    expect(get({ portfolios: out }, 'saxo').balances.etf).toBe(5)
    expect(get({ portfolios: out }, 'saxo').holdings).toEqual([])
    expect(out[1].id).toBe('evil') // an unsafe id is regenerated from the name
    expect(sanitizePortfolios('nope')).toEqual([])
  })

  it('sanitizes an account identity: bounded text, valid colour and kind', () => {
    expect(sanitizeAccount({ name: 'x'.repeat(200), kind: 'depot', accent: 'red' }, 0)).toMatchObject({ name: 'x'.repeat(40), kind: 'brokerage', accent: '#38e1ff' })
  })

  it('drops positions without quantity, and manual positions without a price', () => {
    expect(sanitizeHolding({ providerId: 'X', quantity: 0 })).toBeNull()
    expect(sanitizeHolding({ providerId: 'X', source: 'manual', quantity: 1 })).toBeNull()
    expect(sanitizeHolding({ providerId: 'X', source: 'manual', quantity: 1, manualPrice: 9 })).toMatchObject({ manualPrice: 9 })
  })

  it('lowercases CoinGecko ids', () => {
    expect(sanitizeHolding({ providerId: ' Bitcoin ', source: 'coingecko', quantity: 1, currency: 'DKK' })).toMatchObject({ providerId: 'bitcoin', assetClass: 'crypto' })
  })
})
