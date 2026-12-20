import { describe, expect, it } from 'vitest'
import { platform } from '../../platform/index.js'
import { DEFAULT_VIEW, sanitizeView, VIEW_KEY } from '../config/views.js'
import { hydrateView, viewReducer } from './viewReducer.js'

const apply = (s, patch) => viewReducer(s, { type: 'view/apply', patch })

describe('sanitizeView', () => {
  it('turns nothing, junk and old shapes into the defaults', () => {
    expect(sanitizeView(null)).toEqual(DEFAULT_VIEW)
    expect(sanitizeView('chart')).toEqual(DEFAULT_VIEW)
    expect(sanitizeView({ center: 'pie', chartRange: '5Y', table: { sort: 'colour', dir: 'sideways', assetClass: 'bonds' }, breakdown: { by: 7 } })).toEqual(DEFAULT_VIEW)
  })

  it('keeps valid values and fills the rest', () => {
    const v = sanitizeView({ center: 'table', table: { sort: 'day', account: 'saxo' } })
    expect(v).toMatchObject({ center: 'table', chartRange: '1D', table: { sort: 'day', dir: 'desc', account: 'saxo', assetClass: 'all' } })
  })

  it('picks the natural direction of the sort column when the stored direction is invalid', () => {
    expect(sanitizeView({ table: { sort: 'name', dir: 'up' } }).table.dir).toBe('asc')
    expect(sanitizeView({ table: { sort: 'pnl' } }).table.dir).toBe('desc')
  })

  it('rejects an absurd account id', () => {
    expect(sanitizeView({ table: { account: 'x'.repeat(200) } }).table.account).toBe('all')
    expect(sanitizeView({ table: { account: '' } }).table.account).toBe('all')
  })
})

describe('viewReducer', () => {
  it('switches the central view and keeps every other setting', () => {
    let s = apply(DEFAULT_VIEW, { chartRange: '1M' })
    s = apply(s, { center: 'breakdown' })
    expect(s).toMatchObject({ center: 'breakdown', chartRange: '1M' })
  })

  it('merges table and breakdown patches instead of replacing them', () => {
    let s = apply(DEFAULT_VIEW, { table: { account: 'saxo' } })
    s = apply(s, { table: { assetClass: 'crypto' } })
    expect(s.table).toEqual({ sort: 'value', dir: 'desc', account: 'saxo', assetClass: 'crypto' })
    expect(apply(s, { breakdown: { by: 'account' } }).breakdown.by).toBe('account')
  })

  it('ignores an invalid view instead of breaking the panel', () => {
    expect(apply(DEFAULT_VIEW, { center: 'nonsense' })).toBe(DEFAULT_VIEW)
  })

  it('returns the same object for a no-op (so nothing re-renders or re-saves)', () => {
    expect(apply(DEFAULT_VIEW, { center: 'chart' })).toBe(DEFAULT_VIEW)
    expect(viewReducer(DEFAULT_VIEW, { type: 'unknown' })).toBe(DEFAULT_VIEW)
  })

  it('a header click flips the direction of the sorted column and starts a new column at its natural direction', () => {
    let s = viewReducer(DEFAULT_VIEW, { type: 'table/sort', key: 'value' })
    expect(s.table).toMatchObject({ sort: 'value', dir: 'asc' }) // was value desc
    s = viewReducer(s, { type: 'table/sort', key: 'name' })
    expect(s.table).toMatchObject({ sort: 'name', dir: 'asc' })
    s = viewReducer(s, { type: 'table/sort', key: 'day' })
    expect(s.table).toMatchObject({ sort: 'day', dir: 'desc' })
    expect(viewReducer(s, { type: 'table/sort', key: 'bogus' })).toBe(s)
  })

  it('reset restores the defaults', () => {
    expect(viewReducer(apply(DEFAULT_VIEW, { center: 'table', chartRange: 'ALL' }), { type: 'view/reset' })).toEqual(DEFAULT_VIEW)
  })
})

describe('persistence', () => {
  it('a saved view comes back exactly as it was left, through the platform store', () => {
    let s = apply(DEFAULT_VIEW, { center: 'table', chartRange: '1W', table: { account: 'saxo', assetClass: 'etf', sort: 'name', dir: 'asc' }, breakdown: { by: 'holding' } })
    platform.storage.setItem(VIEW_KEY, JSON.stringify(s))
    expect(hydrateView(platform.storage.getItem(VIEW_KEY))).toEqual(s)
    platform.storage.removeItem(VIEW_KEY)
  })

  it('a missing, corrupt or tampered store falls back to a valid state', () => {
    expect(hydrateView(null)).toEqual(DEFAULT_VIEW)
    expect(hydrateView('{not json')).toEqual(DEFAULT_VIEW)
    expect(hydrateView(JSON.stringify({ center: '<script>', table: [] }))).toEqual(DEFAULT_VIEW)
  })
})
