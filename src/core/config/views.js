import { ASSET_CLASSES } from './portfolios.js'
import { RANGES } from '../lib/history.js'

// The central panel (Zone 5) can show one of several views. This file is the vocabulary and the persisted shape of that
// choice: which view is showing plus each view's own settings (chart range, table sort/filters, breakdown grouping).
// Pure data + a sanitizer, so it runs in Node, tests and the desktop main process alike.

export const VIEW_KEY = 'jarvis.view.v1'

export const CENTER_VIEWS = ['chart', 'table', 'breakdown']
export const VIEW_META = {
  chart: { label: 'Chart', title: 'Portfolio value' },
  table: { label: 'Table', title: 'Holdings' },
  breakdown: { label: 'Breakdown', title: 'Breakdown' },
}

export const CHART_RANGES = Object.keys(RANGES)

/** Sortable table columns; `first` is the direction a fresh click on that column starts with. */
export const TABLE_SORTS = {
  name: { label: 'Asset', first: 'asc' },
  account: { label: 'Account', first: 'asc' },
  class: { label: 'Class', first: 'asc' },
  value: { label: 'Value', first: 'desc' },
  day: { label: 'Day', first: 'desc' },
  pnl: { label: 'P&L', first: 'desc' },
}

export const BREAKDOWN_GROUPS = {
  class: { label: 'Asset class' },
  account: { label: 'Account' },
  holding: { label: 'Holding' },
}

export const DEFAULT_VIEW = {
  center: 'chart',
  chartRange: '1D',
  table: { sort: 'value', dir: 'desc', account: 'all', assetClass: 'all' },
  breakdown: { by: 'class' },
}

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)

/**
 * Merges stored view state over the defaults, discarding anything malformed (a hand-edited file, an older version).
 * The account filter is only checked against a *shape* here - whether that account still exists is decided where the
 * portfolios are known (`resolveAccount` in lib/assets.js).
 */
export function sanitizeView(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const d = DEFAULT_VIEW
  const t = s.table && typeof s.table === 'object' ? s.table : {}
  const b = s.breakdown && typeof s.breakdown === 'object' ? s.breakdown : {}
  const sort = pick(t.sort, Object.keys(TABLE_SORTS), d.table.sort)
  return {
    center: pick(s.center, CENTER_VIEWS, d.center),
    chartRange: pick(s.chartRange, CHART_RANGES, d.chartRange),
    table: {
      sort,
      dir: pick(t.dir, ['asc', 'desc'], TABLE_SORTS[sort].first),
      account: typeof t.account === 'string' && t.account.length > 0 && t.account.length <= 80 ? t.account : d.table.account,
      assetClass: pick(t.assetClass, ['all', ...ASSET_CLASSES], d.table.assetClass),
    },
    breakdown: { by: pick(b.by, Object.keys(BREAKDOWN_GROUPS), d.breakdown.by) },
  }
}

/** Colours for the slices of a "by holding" breakdown (classes and accounts bring their own). */
export const SLICE_PALETTE = ['#38e1ff', '#8b7cff', '#ffb547', '#3dffa2', '#ff6b9d', '#5b8cff', '#f5e663', '#48d1a8', '#c084fc', '#ff8c42', '#7f9bb0', '#94a3b8']
