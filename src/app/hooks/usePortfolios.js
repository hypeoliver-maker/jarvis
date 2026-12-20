import { useEffect, useMemo, useReducer } from 'react'
import { platform } from '../../platform/index.js'
import { hydrateState, LEGACY_PROFILE, portfolioReducer } from '../../core/store/portfolioReducer.js'

const STORAGE_KEY = 'jarvis.portfolios.v2'
const LEGACY_KEYS = ['jarvis.portfolios.v1'] // held invented demo data - purge it

function hydrate() {
  try {
    for (const k of LEGACY_KEYS) platform.storage.removeItem(k)
    return hydrateState(JSON.parse(platform.storage.getItem(STORAGE_KEY)))
  } catch {
    return hydrateState(null)
  }
}

/**
 * Source of truth for the user's profile (base currency, locale) and accounts (balances + optional live positions),
 * persisted to the platform store. Prices and valuation are layered on by usePriceFeed / PortfolioContext.
 */
export function usePortfolios() {
  const [state, dispatch] = useReducer(portfolioReducer, undefined, hydrate)

  useEffect(() => {
    try {
      platform.storage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      /* storage unavailable - keep running in memory; use EXPORT to back up */
    }
  }, [state])

  const actions = useMemo(
    () => ({
      completeSetup: ({ baseCurrency, locale, accounts }) => dispatch({ type: 'setup/complete', baseCurrency, locale, accounts }),
      updateProfile: (patch) => dispatch({ type: 'profile/update', patch }),
      addAccount: (account) => dispatch({ type: 'account/add', account }),
      updateAccount: (id, patch) => dispatch({ type: 'account/update', id, patch }),
      removeAccount: (id) => dispatch({ type: 'account/remove', id }),
      savePortfolio: (portfolioId, { balances, holdings }) => dispatch({ type: 'portfolio/save', portfolioId, balances, holdings }),
      retargetHoldings: (changes) => dispatch({ type: 'holdings/retarget', changes }),
      clearAll: () => dispatch({ type: 'portfolio/clear' }),
      /** Back to the setup wizard (accounts, currency and data are removed). */
      reset: () => dispatch({ type: 'reset' }),
      /** @returns {{ok: boolean, error?: string}} */
      importJson: (text) => {
        try {
          const data = JSON.parse(text)
          if (!data || !Array.isArray(data.portfolios)) return { ok: false, error: 'File has no "portfolios" list.' }
          // Backups written before profiles existed carry no currency: they were always DKK / Danish.
          const legacy = data.baseCurrency == null
          dispatch({ type: 'state/replace', portfolios: data.portfolios, baseCurrency: legacy ? LEGACY_PROFILE.baseCurrency : data.baseCurrency, locale: legacy ? LEGACY_PROFILE.locale : data.locale })
          return { ok: true }
        } catch {
          return { ok: false, error: 'Not valid JSON.' }
        }
      },
    }),
    [],
  )

  const { portfolios, configured, baseCurrency, locale } = state
  const profile = useMemo(() => ({ configured, baseCurrency, locale }), [configured, baseCurrency, locale])
  return { portfolios, profile, actions }
}
