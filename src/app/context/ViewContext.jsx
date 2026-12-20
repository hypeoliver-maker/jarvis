import { createContext, useContext, useEffect, useMemo, useReducer } from 'react'
import { platform } from '../../platform/index.js'
import { VIEW_KEY } from '../../core/config/views.js'
import { hydrateView, viewReducer } from '../../core/store/viewReducer.js'

// What the central panel is showing and how each view is configured (chart range, table sort/filters, breakdown grouping).
// One state, read by the panel, its switcher and the command terminal, so a change from any of them shows up everywhere at
// once. Persisted through the platform store (localStorage in the browser, the data-folder file on desktop), so the
// panel comes back the way it was left. Sits above PortfolioProvider, which re-mounts its subtree on a currency change.

const ViewContext = createContext(null)

export function ViewProvider({ children }) {
  const [view, dispatch] = useReducer(viewReducer, undefined, () => {
    try {
      return hydrateView(platform.storage.getItem(VIEW_KEY))
    } catch {
      return hydrateView(null)
    }
  })

  useEffect(() => {
    try {
      platform.storage.setItem(VIEW_KEY, JSON.stringify(view))
    } catch {
      /* storage unavailable - the view lasts for this session only */
    }
  }, [view])

  const actions = useMemo(
    () => ({
      applyView: (patch) => dispatch({ type: 'view/apply', patch }),
      setCenter: (center) => dispatch({ type: 'view/apply', patch: { center } }),
      setChartRange: (chartRange) => dispatch({ type: 'view/apply', patch: { chartRange } }),
      sortTable: (key) => dispatch({ type: 'table/sort', key }),
      setTable: (table) => dispatch({ type: 'view/apply', patch: { table } }),
      setBreakdownBy: (by) => dispatch({ type: 'view/apply', patch: { breakdown: { by } } }),
      resetView: () => dispatch({ type: 'view/reset' }),
    }),
    [],
  )

  const value = useMemo(() => ({ view, actions }), [view, actions])
  return <ViewContext.Provider value={value}>{children}</ViewContext.Provider>
}

export function useView() {
  const ctx = useContext(ViewContext)
  if (!ctx) throw new Error('useView must be used inside <ViewProvider>')
  return ctx
}
