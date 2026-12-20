import { lazy, Suspense } from 'react'
import { usePortfolioContext } from './context/PortfolioContext.jsx'
import { useUi } from './context/UiContext.jsx'
import { AREA } from './layout/areas.js'
import Zone1TopBar from './zones/Zone1TopBar.jsx'
import Zone2Overview from './zones/Zone2Overview.jsx'
import Zone3Core from './zones/Zone3Core.jsx'
import Zone4Markets from './zones/Zone4Markets.jsx'
import Zone5Center from './zones/Zone5Center.jsx'
import LeftColumn from './zones/LeftColumn.jsx'
import MailToasts from './components/mail/MailToasts.jsx'
import Zone7News from './zones/Zone7News.jsx'
import Zone8Movers from './zones/Zone8Movers.jsx'
import Zone9PortfolioMovers from './zones/Zone9PortfolioMovers.jsx'
import Zone10Events from './zones/Zone10Events.jsx'

// Code-split: the modal/drawer UIs are loaded off the critical path (Zone 5 lazy-loads its own views, recharts included).
const EditPortfolioModal = lazy(() => import('./components/EditPortfolioModal.jsx'))
const ImportWizard = lazy(() => import('./components/import/ImportWizard.jsx'))
const SettingsDrawer = lazy(() => import('./components/SettingsDrawer.jsx'))
const SetupWizard = lazy(() => import('./components/setup/SetupWizard.jsx'))

export default function App() {
  const { portfolios, profile, actions } = usePortfolioContext()
  const { editingId, closeEditor, importOpen, closeImport } = useUi()
  const editing = portfolios.find((p) => p.id === editingId)

  // First run (or after "start over"): nothing is assumed about the user - the wizard collects currency, accounts and markets.
  if (!profile.configured) {
    return (
      <Suspense fallback={null}>
        <SetupWizard />
        {importOpen && <ImportWizard onClose={closeImport} />}
      </Suspense>
    )
  }

  return (
    <>
      {/* 12-col x 4-row grid on lg+; zone placement lives in layout/areas.js.
          The height must be definite so the fr rows split the viewport instead of growing with content
          (zones scroll internally); 960px is the floor for short windows. Rows: top bar (with the alert ticker) | overview row (never
          below 190px: Market status needs it) | chart + news | movers + events. The left column spans the last two. */}
      <main className="mx-auto grid max-w-[1900px] gap-3 p-3 md:grid-cols-2 lg:h-[max(calc(100vh-var(--titlebar-h,0px)),960px)] lg:grid-cols-12 lg:grid-rows-[auto_minmax(190px,0.95fr)_minmax(0,1.6fr)_minmax(0,1fr)]">
        <Zone1TopBar className={AREA.z1} />
        <Zone2Overview className={AREA.z2} />
        <Zone3Core className={AREA.z3} />
        <Zone4Markets className={AREA.z4} />
        <LeftColumn className={AREA.z6} />
        <Zone5Center className={AREA.z5} />
        <Zone7News className={AREA.z7} />
        <Zone8Movers className={AREA.z8} />
        <Zone9PortfolioMovers className={AREA.z9} />
        <Zone10Events className={AREA.z10} />
      </main>

      <MailToasts />
      <Suspense fallback={null}>
        {editing && <EditPortfolioModal key={editing.id} portfolio={editing} onSave={(values) => actions.savePortfolio(editing.id, values)} onClose={closeEditor} />}
        {importOpen && <ImportWizard onClose={closeImport} />}
        <SettingsDrawer />
      </Suspense>
    </>
  )
}
