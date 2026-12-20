import { DEFAULT_VIEW, sanitizeView, TABLE_SORTS } from '../config/views.js'

// State transitions for the central panel's view configuration. Every result goes through sanitizeView, so a bad action
// can never leave the panel in a state it cannot render. Returns the *same* object when nothing changed, so React (and the
// persistence effect) skip the no-op.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Actions:
 *   { type: 'view/apply', patch }   merge { center?, chartRange?, table?: {...}, breakdown?: {...} } (chat + UI both use this)
 *   { type: 'table/sort', key }     click on a column header: same column flips direction, a new one starts at its natural direction
 *   { type: 'view/reset' }          back to the defaults
 */
export function viewReducer(state, action) {
  let next = state
  switch (action.type) {
    case 'view/apply': {
      const p = action.patch ?? {}
      next = sanitizeView({
        ...state,
        ...p,
        table: { ...state.table, ...p.table },
        breakdown: { ...state.breakdown, ...p.breakdown },
      })
      break
    }
    case 'table/sort': {
      if (!TABLE_SORTS[action.key]) return state
      const flip = state.table.sort === action.key
      const dir = flip ? (state.table.dir === 'asc' ? 'desc' : 'asc') : TABLE_SORTS[action.key].first
      next = sanitizeView({ ...state, table: { ...state.table, sort: action.key, dir } })
      break
    }
    case 'view/reset':
      next = DEFAULT_VIEW
      break
    default:
      return state
  }
  return same(next, state) ? state : next
}

/** Reads the persisted value (a JSON string or null) into a valid state. Never throws. */
export function hydrateView(text) {
  try {
    return sanitizeView(text ? JSON.parse(text) : null)
  } catch {
    return DEFAULT_VIEW
  }
}
