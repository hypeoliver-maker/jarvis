import { MAX_ACCOUNTS } from '../config/profile.js'
import { sanitizeAccount, sanitizeBalances, sanitizeHolding, sanitizePortfolios, sanitizeProfile } from './sanitize.js'

// Pure reducer. State: { configured, baseCurrency, locale, portfolios }.
// `configured` is false until the setup wizard has run (or a saved profile / backup was loaded).

export const initialState = () => ({ configured: false, ...sanitizeProfile(null), portfolios: [] })

// Storage and backups written before profiles existed were always in DKK with Danish formatting.
export const LEGACY_PROFILE = { baseCurrency: 'DKK', locale: 'da-DK' }

/** Saved state (any version) -> a valid state. Old saves (no `configured` flag) are migrated, not lost. */
export function hydrateState(saved) {
  if (!saved || typeof saved !== 'object') return initialState()
  const legacy = saved.configured === undefined
  const profile = sanitizeProfile(legacy ? LEGACY_PROFILE : saved)
  const portfolios = sanitizePortfolios(saved.portfolios, profile.baseCurrency)
  return portfolios.length && (legacy || saved.configured) ? { configured: true, ...profile, portfolios } : initialState()
}

const emptyBalances = () => sanitizeBalances(null)

export function portfolioReducer(state, action) {
  switch (action.type) {
    case 'setup/complete': { // wizard: choose currency + locale + accounts
      const { baseCurrency, locale } = sanitizeProfile(action)
      const portfolios = sanitizePortfolios((action.accounts ?? []).map((a) => ({ ...a, id: undefined })), baseCurrency)
      return portfolios.length ? { configured: true, baseCurrency, locale, portfolios } : state
    }

    case 'profile/update': { // currency / locale. Typed balances are NOT converted - they simply mean the new currency.
      const next = sanitizeProfile({ baseCurrency: state.baseCurrency, locale: state.locale, ...action.patch })
      return { ...state, ...next }
    }

    case 'account/add': {
      if (state.portfolios.length >= MAX_ACCOUNTS) return state
      const def = sanitizeAccount(action.account, state.portfolios.length, state.portfolios.map((p) => p.id))
      return { ...state, portfolios: [...state.portfolios, { ...def, balances: emptyBalances(), holdings: [] }] }
    }

    case 'account/update': // name / kind / note / accent only - never the id, balances or positions
      return {
        ...state,
        portfolios: state.portfolios.map((p, i) => {
          if (p.id !== action.id) return p
          const { name, kind, note, accent } = sanitizeAccount({ ...p, ...action.patch, id: p.id }, i, [])
          return { ...p, name, kind, note, accent }
        }),
      }

    case 'account/remove':
      return state.portfolios.length <= 1 ? state : { ...state, portfolios: state.portfolios.filter((p) => p.id !== action.id) }

    case 'portfolio/save': // modal save: replaces balances + positions of one portfolio
      return {
        ...state,
        portfolios: state.portfolios.map((p) =>
          p.id === action.portfolioId
            ? {
                ...p,
                balances: sanitizeBalances(action.balances),
                holdings: (action.holdings ?? []).map((h) => sanitizeHolding(h, state.baseCurrency)).filter(Boolean),
              }
            : p,
        ),
      }

    case 'holdings/retarget': // { changes: [{ portfolioId, holdingId, ticker?, unresolved? }] }: identify a position (live Yahoo ticker) or say why it cannot be identified
      return {
        ...state,
        portfolios: state.portfolios.map((p) => ({
          ...p,
          holdings: p.holdings.map((h) => {
            const c = action.changes.find((x) => x.portfolioId === p.id && x.holdingId === h.id)
            if (!c) return h
            // A ticker keeps quantity, cost and name, drops a manual price / import stamp, and clears an earlier "unresolved". No ticker: just the reason.
            const next = c.ticker ? { ...h, source: 'yahoo', providerId: c.ticker, unresolved: undefined } : { ...h, unresolved: c.unresolved }
            return sanitizeHolding(next, state.baseCurrency) ?? h
          }),
        })),
      }

    case 'portfolio/clear': // zero every balance and drop every position, keep the accounts
      return { ...state, portfolios: state.portfolios.map((p) => ({ ...p, balances: emptyBalances(), holdings: [] })) }

    case 'state/replace': { // JSON backup import (also the migration path for state saved before profiles existed)
      const profile = sanitizeProfile({ baseCurrency: action.baseCurrency ?? state.baseCurrency, locale: action.locale ?? state.locale })
      const portfolios = sanitizePortfolios(action.portfolios, profile.baseCurrency)
      return portfolios.length ? { configured: true, ...profile, portfolios } : state
    }

    case 'reset': // back to the setup wizard
      return initialState()

    default:
      return state
  }
}
