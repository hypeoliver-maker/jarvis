import { afterEach, describe, expect, it } from 'vitest'
import { CURRENCIES, approxToBase, isLocale } from '../config/currencies.js'
import { regionDefaults, slugify, uniqueId, US_WATCHLIST } from '../config/profile.js'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../config/settings.js'
import { fallbackRates } from '../services/prices/fx.js'
import { configureFormat, formatMoney, formatSigned, getBaseCurrency } from './format.js'
import { EXCHANGES, marketStatus } from './markets.js'
import { valueAll } from './valuation.js'

afterEach(() => configureFormat({ locale: 'en-US', currency: 'USD' }))

describe('formatting follows the profile', () => {
  it('groups digits by locale and labels amounts with the base currency', () => {
    configureFormat({ locale: 'en-US', currency: 'USD' })
    expect(formatMoney(1234567.8)).toBe('1,234,568 USD')
    expect(formatSigned(-5)).toBe('-5 USD')
    configureFormat({ locale: 'de-DE', currency: 'EUR' })
    expect(formatMoney(1234567.8)).toBe('1.234.568 EUR')
    expect(getBaseCurrency()).toBe('EUR')
    expect(formatMoney(10, 'CHF')).toBe('10 CHF') // an explicit currency always wins
  })

  it('falls back to en-US for a locale the runtime cannot use', () => {
    configureFormat({ locale: 'xx-INVALID-LOCALE-TAG-TOO-LONG-1234' })
    expect(formatMoney(1000)).toBe('1,000 USD')
    expect(isLocale('da-DK')).toBe(true)
    expect(isLocale('nonsense!!')).toBe(false)
  })
})

describe('FX fallback for any base currency', () => {
  it('is anchored on the base (1 base = 1) and flagged as approximate', () => {
    for (const base of ['USD', 'EUR', 'JPY', 'DKK']) {
      const r = fallbackRates(base)
      expect(r).toMatchObject({ base, source: 'fallback' })
      expect(r.toBase[base]).toBe(1)
      expect(Object.keys(r.toBase).sort()).toEqual([...CURRENCIES].sort())
    }
  })

  it('cross rates are consistent: USD in EUR is the inverse of EUR in USD', () => {
    expect(approxToBase('USD').EUR * approxToBase('EUR').USD).toBeCloseTo(1, 6)
    expect(approxToBase('JPY').USD).toBeGreaterThan(100) // 1 USD is worth well over 100 yen
  })
})

describe('valuation in a non-DKK base currency', () => {
  const rates = { base: 'USD', toBase: { USD: 1, EUR: 1.1, DKK: 0.15 }, source: 'live' }
  const portfolios = [
    {
      id: 'a', name: 'Fidelity', kind: 'brokerage', accent: '#111111', note: '',
      balances: { stock: 0, etf: 0, crypto: 0, cash: 1000 },
      holdings: [
        { id: '1', providerId: 'AAPL', name: 'Apple', assetClass: 'stock', source: 'yahoo', currency: 'USD', quantity: 10 },
        { id: '2', providerId: 'SAP.DE', name: 'SAP', assetClass: 'stock', source: 'yahoo', currency: 'EUR', quantity: 2 },
      ],
    },
  ]
  const quotes = { 'yahoo:AAPL': { price: 200, prevClose: 190, currency: 'USD', provider: 'yahoo', live: true }, 'yahoo:SAP.DE': { price: 100, prevClose: 100, currency: 'EUR', provider: 'yahoo', live: true } }

  it('values everything in the profile currency and carries the account identity', () => {
    const v = valueAll(portfolios, quotes, rates)
    expect(v.baseCurrency).toBe('USD')
    expect(v.netWorth).toBeCloseTo(1000 + 10 * 200 + 2 * 100 * 1.1)
    expect(v.byPortfolio[0]).toMatchObject({ name: 'Fidelity', kind: 'brokerage', accent: '#111111' })
    expect(v.dayChange).toBeCloseTo(10 * 10)
  })

  it('a position in the base currency needs no rate at all', () => {
    const v = valueAll(portfolios, quotes, { base: 'USD', toBase: {} })
    expect(v.byPortfolio[0].positions[0]).toMatchObject({ priced: true, valueBase: 2000 })
    expect(v.byPortfolio[0].positions[1].priced).toBe(false) // EUR without a rate stays unpriced, never invented
  })
})

describe('exchanges', () => {
  it('shows only the chosen exchanges, in the chosen order, and ignores unknown ids', () => {
    const rows = marketStatus(new Date('2026-09-21T14:00:00Z'), ['tse', 'nyse', 'nope'])
    expect(rows.map((r) => r.id)).toEqual(['tse', 'nyse'])
    expect(marketStatus(new Date('2026-09-21T14:00:00Z'))).toHaveLength(EXCHANGES.length)
  })
})

describe('regional defaults and settings', () => {
  it('suggests local exchanges and names for the base currency, US names for everyone, nothing for unknown currencies', () => {
    expect(regionDefaults('DKK').exchanges).toContain('cph')
    expect(regionDefaults('DKK').watchlist).toEqual(expect.arrayContaining(['AAPL', 'NOVO-B.CO']))
    expect(regionDefaults('GBP').exchanges[0]).toBe('lse')
    expect(regionDefaults('USD').watchlist).toEqual(US_WATCHLIST)
    const unknown = regionDefaults('ZAR')
    expect(unknown.exchanges.length).toBeGreaterThan(0)
    expect(unknown.watchlist).toEqual(US_WATCHLIST)
  })

  it('has no personal defaults: the default watchlist is US-only and only known exchanges are kept', () => {
    expect(DEFAULT_SETTINGS.watchlist.every((t) => !t.includes('.'))).toBe(true)
    expect(sanitizeSettings({ exchanges: ['lse', 'mars', 'lse', 'nyse'] }).exchanges).toEqual(['lse', 'nyse'])
  })

  it('settings saved before exchanges were selectable keep the five they always showed; a fresh install gets the neutral set', () => {
    expect(sanitizeSettings({ clock24h: false }).exchanges).toEqual(['nyse', 'cph', 'xetra', 'lse', 'tse'])
    expect(sanitizeSettings(null).exchanges).toEqual(DEFAULT_SETTINGS.exchanges)
  })
})

describe('ids', () => {
  it('slugifies names in any script and keeps ids unique', () => {
    expect(slugify('Nordnet Savings')).toBe('nordnet-savings')
    expect(slugify('Ørsted & Søn')).toMatch(/rsted/)
    expect(slugify('   ')).toBe('account')
    expect(uniqueId('main', ['main', 'main-2'])).toBe('main-3')
  })
})
