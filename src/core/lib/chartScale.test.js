import { describe, expect, it } from 'vitest'
import { nextRecordIn } from './history.js'
import { niceScale, timeTicks } from './chartScale.js'

describe('niceScale', () => {
  it('gives round tick values that enclose the data with breathing room', () => {
    const s = niceScale(100_200, 101_100, 4)
    expect(s.ticks.every((t) => t % 100 === 0)).toBe(true)
    expect(s.domain[0]).toBeLessThan(100_200)
    expect(s.domain[1]).toBeGreaterThan(101_100)
    expect(s.ticks.length).toBeGreaterThanOrEqual(3)
    expect(s.ticks.length).toBeLessThanOrEqual(8)
    expect(s.ticks).toEqual([...s.ticks].sort((a, b) => a - b))
  })

  it('a flat series still gets a readable range around it, and a non-negative series never gets a negative axis', () => {
    const flat = niceScale(5000, 5000)
    expect(flat.domain[0]).toBeLessThan(5000)
    expect(flat.domain[1]).toBeGreaterThan(5000)
    expect(niceScale(0, 3).domain[0]).toBe(0)
    expect(niceScale(-50, 50).domain[0]).toBeLessThan(0)
  })

  it('handles small, huge and invalid input', () => {
    expect(niceScale(0.001, 0.004).ticks.length).toBeGreaterThan(2)
    expect(niceScale(2e9, 2.1e9).ticks.every(Number.isFinite)).toBe(true)
    expect(niceScale(NaN, 1)).toBeNull()
    expect(niceScale(1, Infinity)).toBeNull()
  })
})

describe('timeTicks', () => {
  const at = (y, m, d, h = 0, min = 0) => new Date(y, m, d, h, min).getTime() // local time

  it('lands on whole local hours for a day', () => {
    const t = timeTicks(at(2026, 8, 19, 9, 17), at(2026, 8, 20, 9, 17), 5)
    expect(t.length).toBeGreaterThanOrEqual(3)
    expect(t.length).toBeLessThanOrEqual(8)
    for (const x of t) expect(new Date(x).getMinutes()).toBe(0)
    expect(t[0]).toBeGreaterThanOrEqual(at(2026, 8, 19, 9, 17))
    expect(t.at(-1)).toBeLessThanOrEqual(at(2026, 8, 20, 9, 17))
  })

  it('lands on local midnights for a week or a month', () => {
    for (const x of timeTicks(at(2026, 8, 1, 13), at(2026, 8, 8, 13), 5)) expect([new Date(x).getHours(), new Date(x).getMinutes()]).toEqual([0, 0])
  })

  it('uses the 1st of a month for a year or more, and returns the lone point for an empty span', () => {
    const t = timeTicks(at(2025, 9, 14), at(2026, 8, 19), 5)
    expect(t.length).toBeGreaterThanOrEqual(3)
    for (const x of t) expect(new Date(x).getDate()).toBe(1)
    expect(timeTicks(5, 5)).toEqual([5])
  })
})

describe('nextRecordIn', () => {
  it('counts down to the next scheduled reading and is 0 when one is due or nothing was recorded', () => {
    expect(nextRecordIn({ t: 1_000_000 }, 1_000_000 + 60_000)).toBe(4 * 60_000)
    expect(nextRecordIn({ t: 1_000_000 }, 1_000_000 + 10 * 60_000)).toBe(0)
    expect(nextRecordIn(undefined, 5)).toBe(0)
  })
})
