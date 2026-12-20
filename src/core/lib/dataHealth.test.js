import { describe, expect, it } from 'vitest'
import { ago, assessDataHealth } from './dataHealth.js'

const NOW = 1_800_000_000_000
const q = (over = {}) => ({ live: true, provider: 'yahoo', asOf: NOW - 30_000, ...over })
const base = () => ({
  now: NOW,
  online: true,
  refreshMs: 60_000,
  marketsOpen: true,
  feed: { status: 'live', lastUpdated: NOW - 8_000, quotes: { a: q(), b: q({ provider: 'finnhub' }) } },
  movers: { status: 'ready', updatedAt: NOW - 12_000 },
})
const assess = (patch = {}) => assessDataHealth({ ...base(), ...patch })
const state = (h, id) => h.checks.find((c) => c.id === id).state

describe('assessDataHealth', () => {
  it('is LIVE when prices and movers are fresh, and names the providers', () => {
    const h = assess()
    expect(h.level).toBe('live')
    expect(h.label).toBe('LIVE')
    expect(h.detail).toContain('PRICES 8S AGO')
    expect(h.detail).toContain('YAHOO + FINNHUB')
    expect(h.checks.map((c) => c.state)).toEqual(['ok', 'ok', 'ok'])
  })

  it('says so when markets are closed instead of implying a live tape', () => {
    expect(assess({ marketsOpen: false }).detail).toContain('MARKETS CLOSED')
  })

  it('is OFFLINE without a network, whatever the feeds last said', () => {
    const h = assess({ online: false })
    expect(h.level).toBe('offline')
    expect(state(h, 'network')).toBe('bad')
  })

  it('is CONNECTING before anything has arrived', () => {
    const h = assess({ feed: { status: 'loading', lastUpdated: null, quotes: {} }, movers: { status: 'loading', updatedAt: null } })
    expect(h.level).toBe('connecting')
    expect(h.detail).toBe('AWAITING FIRST SYNC')
  })

  it('is PARTIAL when only some quotes come through', () => {
    const h = assess({ feed: { status: 'partial', lastUpdated: NOW - 5_000, quotes: { a: q(), b: q({ live: false, stale: true }) } } })
    expect(h.level).toBe('partial')
    expect(h.checks.find((c) => c.id === 'prices').text).toContain('1/2 quotes')
    expect(h.detail).toBe('PRICES 1/2 QUOTES · 5S AGO')
  })

  it('is PARTIAL when one feed fails and the other works, NO DATA when both do', () => {
    const feedDown = { status: 'error', lastUpdated: NOW - 5_000, quotes: {} }
    expect(assess({ feed: feedDown }).level).toBe('partial')
    // a failed attempt must not read like a fresh price: the detail names the failing link
    expect(assess({ feed: feedDown }).detail).toBe('PRICES NO QUOTES, LAST TRY 5S AGO')
    expect(assess({ feed: feedDown, movers: { status: 'error', updatedAt: null } }).level).toBe('nodata')
  })

  it('is STALE when the data is older than three refresh intervals (min three minutes)', () => {
    const old = { ...base().feed, lastUpdated: NOW - 4 * 60_000 }
    const h = assess({ feed: old })
    expect(h.level).toBe('stale')
    expect(h.checks.find((c) => c.id === 'prices').text).toContain('stale')
    // a slow refresh setting widens the window: 4 minutes old is fine at a 5-minute interval
    expect(assess({ feed: old, refreshMs: 300_000 }).level).toBe('live')
  })

  it('treats a failing movers refresh (old data kept) as stale', () => {
    expect(assess({ movers: { status: 'stale', updatedAt: NOW - 90_000 } }).level).toBe('stale')
  })

  it('does not penalise a portfolio without live positions', () => {
    const h = assess({ feed: { status: 'idle', lastUpdated: NOW - 1_000, quotes: {} } })
    expect(h.level).toBe('live')
    expect(state(h, 'prices')).toBe('idle')
    expect(h.detail).toContain('QUOTES 12S AGO')
  })
})

describe('ago', () => {
  it('formats seconds, minutes and hours', () => {
    expect(ago(4_000)).toBe('4s')
    expect(ago(125_000)).toBe('2m')
    expect(ago(3 * 3_600_000)).toBe('3h')
    expect(ago(-5)).toBe('0s')
  })
})
