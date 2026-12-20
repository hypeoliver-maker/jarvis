import { describe, expect, it } from 'vitest'
import { createIds } from './ids.js'

// Hand-derived: 36 in base 36 is "10", padded to nine digits; a random() of 0, 0.5, 0.999 and 0.03 picks characters 0, i (18), z (35) and 1.
const sequence = (values) => {
  let i = 0
  return () => values[i++ % values.length]
}

describe('ids', () => {
  it('builds prefix - time (nine base-36 digits) - four random base-36 characters', () => {
    const ids = createIds({ now: () => 36, random: sequence([0, 0.5, 0.999, 0.03]) })
    expect(ids.item()).toBe('m-0000000100iz1')
    expect(ids.proposal()).toBe('p-0000000100iz1')
    expect(ids.conversation()).toBe('c-0000000100iz1')
  })

  it('later ids sort after earlier ones (the time comes first)', () => {
    let clock = 1_000_000
    const ids = createIds({ now: () => clock, random: () => 0.5 })
    const first = ids.item()
    clock += 1
    expect(ids.item() > first).toBe(true)
  })

  it('every id is safe to use as a collection name part and short', () => {
    const ids = createIds({ now: () => 1_700_000_000_000, random: () => 0.123 })
    for (const id of [ids.item(), ids.proposal(), ids.conversation()]) expect(id).toMatch(/^[a-z]-[a-z0-9]{13}$/)
  })

  it('without injected time and randomness it still produces distinct ids', () => {
    const ids = createIds()
    const seen = new Set(Array.from({ length: 200 }, () => ids.item()))
    expect(seen.size).toBe(200)
  })
})
