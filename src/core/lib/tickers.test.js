import { describe, expect, it } from 'vitest'
import { cleanTicker, lookupName, looksLikeTicker, normName } from './tickers.js'

describe('lookupName: exact names only', () => {
  it.each([
    ['Arista Networks', 'ANET'],
    ['Arista Networks Inc.', 'ANET'],
    ['Constellation Energy', 'CEG'],
    ['CONSTELLATION ENERGY CORP', 'CEG'],
    ['Nebius, Inc.', 'NBIS'],
    ['Nokia Oyj', 'NOK'],
    ['Johnson & Johnson', 'JNJ'],
    ['Vestas Wind Systems A/S', 'VWS.CO'],
    ['Applied Materials Inc', 'AMAT'],
    ['Novo Nordisk B', 'NOVO-B.CO'],
  ])('%s -> %s', (name, ticker) => {
    expect(lookupName(name)).toBe(ticker)
  })

  it('never matches by prefix: this is how "iShares Core S&P 500 ETF USD Acc" used to become IVV', () => {
    expect(lookupName('iShares Core S&P 500 ETF USD Acc')).toBeNull()
    expect(lookupName('iShares Core S&P 500 UCITS ETF')).toBeNull()
    expect(lookupName('Nokia Solutions and Networks')).toBeNull()
    expect(lookupName('Armstrong World')).toBeNull() // starts with "arm"
    expect(lookupName('Arista Networks Holdings Group Something')).toBeNull()
  })

  it('holds no funds or ETFs (many near-identical ones exist), only companies', () => {
    for (const fund of ['iShares Core S&P 500', 'Vanguard S&P 500 ETF', 'SPDR S&P 500', 'Invesco QQQ', 'Vanguard Total Stock Market', 'iShares Core MSCI Europe UCITS ETF']) expect(lookupName(fund)).toBeNull()
  })

  it('a company with several share classes matches only WITH its class - "Mærsk" alone does not say which', () => {
    expect(lookupName('Maersk A')).toBe('MAERSK-A.CO')
    expect(lookupName('Maersk B')).toBe('MAERSK-B.CO')
    expect(lookupName('Maersk')).toBeNull()
    expect(lookupName('A.P. Møller - Mærsk A/S')).toBeNull()
    expect(lookupName('Novo Nordisk A/S')).toBeNull()
    expect(lookupName('Arista Networks Inc. Class C')).toBeNull() // the class is part of the name now
  })

  it('handles nothing', () => {
    expect(lookupName('')).toBeNull()
    expect(lookupName(null)).toBeNull()
    expect(lookupName('Some Unknown Company')).toBeNull()
  })
})

describe('normName', () => {
  it('drops case, punctuation and legal suffixes', () => {
    expect(normName('Johnson & Johnson')).toBe('johnson and johnson')
    expect(normName('Novo Nordisk A/S')).toBe('novo nordisk')
    expect(normName('A.P. Møller - Mærsk A')).toBe('a p moeller maersk a') // æøå folded; the share class stays
    expect(normName('  The Walt Disney Company ')).toBe('walt disney')
  })
})

describe('cleanTicker: broker / vendor symbol styles', () => {
  it.each([
    ['NBIS US', 'NBIS'],
    ['nbis us equity', 'NBIS'],
    ['NBIS.US', 'NBIS'],
    ['NASDAQ:NBIS', 'NBIS'],
    ['US:CEG', 'CEG'],
    ['NOKIA FH', 'NOKIA.HE'],
    ['NOVO-B DC', 'NOVO-B.CO'],
    ['SAP GY', 'SAP.DE'],
    ['NVDA.O', 'NVDA'],
    ['NVDA', 'NVDA'],
    ['NOVO-B.CO', 'NOVO-B.CO'],
    ['BATS:XLON', 'BATS:XLON'], // "TICKER:MIC" is left for the importer's exchange handling
  ])('%s -> %s', (raw, want) => {
    expect(cleanTicker(raw)).toBe(want)
  })

  it('returns null for nothing', () => {
    expect(cleanTicker('  ')).toBeNull()
    expect(cleanTicker(null)).toBeNull()
  })
})

describe('looksLikeTicker', () => {
  it('tells symbols from names', () => {
    for (const t of ['ANET', 'CEG', 'NOVO-B.CO', 'BRK-B', 'VWS.CO']) expect(looksLikeTicker(t)).toBe(true)
    for (const n of ['ARISTA NETWORKS', 'Constellation Energy', 'NEBIUS INC', '']) expect(looksLikeTicker(n)).toBe(false)
  })
})
