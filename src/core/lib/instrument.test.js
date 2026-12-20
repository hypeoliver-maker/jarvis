import { describe, expect, it } from 'vitest'
import { assessMatch, classOfType, describeName, fixMojibake, fold, queryVariants, tokenMatches } from './instrument.js'
import { META } from '../../testing/fakeYahoo.js'

const listing = (ticker) => ({ names: [META[ticker].longName, META[ticker].shortName], symbol: ticker })
const assess = (file, ticker, opts) => assessMatch(file, listing(ticker), opts)

describe('fixMojibake: UTF-8 read as Windows-1252', () => {
  it.each([
    ['A.P.M. - MÃ¦rsks A', 'A.P.M. - Mærsks A'],
    ['MÃ¸ller', 'Møller'],
    ['Ã…rhus', 'Århus'],
    ['Ã˜rsted', 'Ørsted'],
    ['CafÃ©', 'Café'],
  ])('%s -> %s', (bad, good) => {
    expect(fixMojibake(bad)).toBe(good)
  })

  it('leaves correct text alone, including real æøå and a stray "Ã"', () => {
    for (const ok of ['A.P. Møller - Mærsk A', 'Ørsted', 'plain ascii', 'Straße', 'ÃƒÂ', '']) expect(fixMojibake(ok)).toBe(ok)
    expect(fixMojibake(null)).toBe('')
  })
})

describe('describeName', () => {
  it('finds the words that name the issuer, the share class and the Acc / UCITS marks', () => {
    expect(describeName('A.P.M. - Mærsks A')).toMatchObject({ core: ['maersks'], shareClass: 'a' })
    expect(describeName('A.P. Møller - Mærsk A/S')).toMatchObject({ core: ['moeller', 'maersk'], shareClass: null }) // "A/S" is a legal form, not class A
    expect(describeName('A.P. Møller - Mærsk B A/S')).toMatchObject({ shareClass: 'b' })
    expect(describeName('Brightwater Indeks - Alle Markeder A5')).toMatchObject({ core: ['brightwater', 'indeks', 'alle', 'markeder'], shareClass: 'a5' })
    const ishares = describeName('iShares Core S&P 500 ETF USD Acc')
    expect(ishares.core).toEqual(['ishares', 'core', '500'])
    expect([...ishares.marks]).toEqual(['acc'])
    expect([...describeName('iShares Core S&P 500 UCITS ETF USD (Acc)').marks].sort()).toEqual(['acc', 'ucits'])
  })
})

describe('tokenMatches', () => {
  it('allows a start, a known abbreviation and one typo - and nothing looser', () => {
    expect(tokenMatches('scan', 'scandinavian')).toBe(true)
    expect(tokenMatches('grp', 'group')).toBe(true)
    expect(tokenMatches('maersks', 'maersk')).toBe(true)
    expect(tokenMatches('moller', 'moeller')).toBe(true)
    expect(tokenMatches('mrk', 'market')).toBe(false) // "letters in order" would match this
    expect(tokenMatches('ab', 'abc')).toBe(false) // too short to be a prefix
    expect(tokenMatches('novonesis', 'novozymes')).toBe(false)
  })
})

describe('assessMatch: the three instruments from the bug report', () => {
  it('IVV is NOT the Acc UCITS iShares S&P 500 ETF; the UCITS listing is', () => {
    const file = 'iShares Core S&P 500 ETF USD Acc'
    const ivv = assess(file, 'IVV')
    expect(ivv.ok).toBe(false)
    expect(ivv.reasons.join(' ')).toMatch(/Acc.*neither accumulating nor UCITS/)
    expect(assess(file, 'SXR8.DE').ok).toBe(true)
    expect(assess(file, 'CSPX.L').ok).toBe(true)
  })

  it('Mærsk A is not Mærsk B, although both have the same long name', () => {
    const file = 'A.P.M. - Mærsks A'
    expect(assess(file, 'MAERSK-A.CO').ok).toBe(true)
    const b = assess(file, 'MAERSK-B.CO')
    expect(b.ok).toBe(false)
    expect(b.reasons.join(' ')).toMatch(/share class A in the file, B/)
    expect(assess('A.P. Møller - Mærsk B', 'MAERSK-B.CO').ok).toBe(true)
  })

  it('Brightwater A5 needs the A5 share class: not the class-less line, not B5', () => {
    const file = 'Brightwater Indeks - Alle Markeder A5'
    expect(assess(file, 'BWIAM.ST').ok).toBe(true)
    expect(assess(file, 'BWIAM.CO').ok).toBe(false)
    expect(assess(file, '0P0000BWX5.CO').ok).toBe(false)
  })
})

describe('assessMatch: general behaviour', () => {
  it('accepts the usual differences between a file and Yahoo: legal forms, class letters Yahoo drops, abbreviations', () => {
    expect(assess('Constellation Energy A', 'CEG').ok).toBe(true) // Yahoo does not carry the class in the name
    expect(assess('Arista Networks C', 'ANET').ok).toBe(true)
    expect(assess('Johnson & Johnson', 'JNJ').ok).toBe(true)
    expect(assess('Nord.Shipping Grp', 'NSG.CO').ok).toBe(true)
    expect(assess('iShares Core MSCI Europe UCITS ETF EUR (Acc)', 'IMAE.AS').ok).toBe(true)
  })

  it('rejects a listing whose name simply is not this instrument', () => {
    expect(assess('iShares Core S&P 500 ETF USD Acc', 'IMAE.AS').ok).toBe(false)
    expect(assess('Nokia', 'JNJ').ok).toBe(false)
    expect(assess('', 'JNJ').ok).toBe(false)
  })

  it('a curated ticker (the file\'s own symbol, the dictionary) survives a renamed company but not a contradicted property', () => {
    expect(assess('Novonesis B', 'NSIS-B.CO').ok).toBe(false) // Yahoo still says "Novozymes": as a mere search hit this would not pass...
    expect(assess('Novonesis B', 'NSIS-B.CO', { curated: true }).ok).toBe(true) // ...but the curated dictionary entry does
    expect(assess('iShares Core S&P 500 ETF USD Acc', 'IVV', { curated: true }).ok).toBe(false) // a trusted source cannot override Acc vs not-Acc
    expect(assess('Mærsk A', 'MAERSK-B.CO', { curated: true }).ok).toBe(false)
  })
})

describe('queryVariants', () => {
  it('finds nothing-to-something for the names Yahoo answers with nothing', () => {
    const v = queryVariants('iShares Core S&P 500 ETF USD Acc')
    expect(v[0]).toBe('ishares core s&p 500 etf usd acc')
    expect(v).toContain('ishares core s&p 500')
    expect(v).toContain('ishares core s&p 500 ucits etf') // an Acc fund is a UCITS fund
    expect(queryVariants('A.P.M. - MÃ¦rsks A')).toEqual(expect.arrayContaining(['maersks', 'maersk'])) // mojibake fixed; the stray genitive "s" dropped
    expect(queryVariants('Brightwater Indeks - Alle Markeder A5')[0]).toBe('brightwater indeks - alle markeder a5')
  })

  it('does not search a whole fund family by one brand word, and handles nothing', () => {
    expect(queryVariants('iShares Core S&P 500 ETF USD Acc')).not.toContain('ishares')
    expect(queryVariants('   ')).toEqual([])
  })
})

describe('helpers', () => {
  it('fold and classOfType', () => {
    expect(fold('A.P. Møller - Mærsk Å')).toBe('a.p. moeller - maersk aa')
    expect(classOfType('EQUITY')).toBe('stock')
    expect(classOfType('etf')).toBe('etf')
    expect(classOfType('MUTUALFUND')).toBe('etf')
    expect(classOfType('CRYPTOCURRENCY')).toBeNull()
    expect(classOfType(undefined)).toBeNull()
  })
})
