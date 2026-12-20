import { describe, expect, it } from 'vitest'
import { numbersIn, readingsOf, ungrounded, valuesOf } from './grounding.js'

describe('reading numbers in either notation', () => {
  it.each([
    ['1.870.187', [1870187]],
    ['1,870,187', [1870187]],
    ['1.234,5', [1234.5]],
    ['1,234.5', [1234.5]],
    ['13,1', [13.1]],
    ['13.1', [13.1]],
    ['0.30', [0.3]],
    ['1 234', [1234]], // no-break space groups thousands
    ['1 234,5', [1234.5]],
  ])('%s -> %j', (raw, values) => expect(valuesOf(raw)).toEqual(values))

  it('keeps both meanings of an ambiguous "1.234" (a decimal or a thousands group)', () => {
    expect(valuesOf('1.234').sort()).toEqual([1.234, 1234])
    expect(readingsOf('1.234').find((r) => r.value === 1.234).decimals).toBe(3)
  })

  it('finds numbers in text (the value ignores the sign) and knows a percentage', () => {
    const found = numbersIn('Net worth +1.870.187 DKK (-3,93%) on 22 accounts')
    expect(found.map((n) => n.raw)).toEqual(['+1.870.187', '-3,93', '22'])
    expect(found.map((n) => n.percent)).toEqual([false, true, false])
  })

  it('does not read pieces of a date or a ticker as figures', () => {
    expect(numbersIn('on 22.8.2026').map((n) => n.raw)).toEqual(['22.8'])
    expect(numbersIn('VWCE.DE and S&P 500 UCITS').map((n) => n.raw)).toEqual(['500'])
  })
})

describe('ungrounded: figures in an answer that were not in the data', () => {
  const given = 'Net worth 1.870.187 DKK. Crypto 245.295 DKK (13.1%). The 3 largest positions together are 35.0%. Over 1 month: +49.161 DKK (+2.70%) on 22.8.2026.'

  it('accepts figures copied from the data, in either notation', () => {
    expect(ungrounded('Crypto is 245.295 DKK, 13,1% of net worth.', given)).toEqual([])
    expect(ungrounded('Net worth is 1,870,187 DKK.', given)).toEqual([])
    expect(ungrounded('Up 49.161 DKK (+2.70%).', given)).toEqual([])
  })

  it('flags a figure that is not there, including one the model calculated itself', () => {
    expect(ungrounded('Crypto would fall to 170.710 DKK.', given)).toEqual(['170.710'])
    expect(ungrounded('Together 12.5% of your money.', given)).toEqual(['12.5'])
    expect(ungrounded('Net worth is 1.870.188 DKK.', given)).toEqual(['1.870.188']) // one krone off is not the figure
  })

  it('accepts rounding to the precision written ("13%" for 13.1%) but not a different figure', () => {
    expect(ungrounded('About 13% is crypto.', given)).toEqual([])
    expect(ungrounded('About 14% is crypto.', given)).toEqual(['14'])
    expect(ungrounded('Crypto is 13.2% of the total.', given)).toEqual(['13.2'])
  })

  it('does not check counts, list numbers, days or years, but always checks percentages', () => {
    expect(ungrounded('1. Apple\n2. Microsoft\nYou hold 7 positions; on 5 May 2026 ...', given)).toEqual([])
    expect(ungrounded('That is 7% of your money.', given)).toEqual(['7'])
  })

  it('takes several source texts', () => {
    expect(ungrounded('Falls by 73.589 DKK.', [given, 'COMPUTED: 73.589 DKK'])).toEqual([])
  })

  it('lists each offending figure once', () => {
    expect(ungrounded('It is 999.999 DKK, yes 999.999 DKK.', given)).toEqual(['999.999'])
  })
})
