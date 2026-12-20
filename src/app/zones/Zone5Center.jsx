import { lazy, Suspense } from 'react'
import { Activity, PieChart, Table2 } from 'lucide-react'
import { CENTER_VIEWS, VIEW_META } from '../../core/config/views.js'
import Panel from '../components/ui/Panel.jsx'
import Segmented from '../components/ui/Segmented.jsx'
import { useView } from '../context/ViewContext.jsx'

// Each view is its own chunk: recharts only loads if the chart is (or becomes) the visible view.
const VIEWS = {
  chart: lazy(() => import('../components/center/ChartView.jsx')),
  table: lazy(() => import('../components/center/TableView.jsx')),
  breakdown: lazy(() => import('../components/center/BreakdownView.jsx')),
}
const ICONS = { chart: Activity, table: Table2, breakdown: PieChart }
const OPTIONS = CENTER_VIEWS.map((id) => ({ id, label: VIEW_META[id].label, icon: ICONS[id] }))

// Zone 5, the central panel: one slot that shows whichever view is selected - from the switcher here, or from the terminal
// ("chart", "table", "breakdown by account"). The choice and each view's settings live in ViewContext and are persisted.
// The view is keyed, so a switch remounts it and it fades in (see .view-enter in index.css).
export default function Zone5Center({ className }) {
  const { view, actions } = useView()
  const id = view.center
  const View = VIEWS[id]

  return (
    <Panel
      title={VIEW_META[id].title}
      icon={ICONS[id]}
      zone={5}
      className={className}
      actions={<Segmented label="Central view" value={id} options={OPTIONS} onChange={actions.setCenter} idPrefix="center" controls="center-view" hideLabelsBelowSm />}
    >
      <div key={id} id="center-view" role="tabpanel" aria-labelledby={`center-tab-${id}`} className="view-enter flex min-h-0 flex-1 flex-col">
        <Suspense fallback={null}>
          <View />
        </Suspense>
      </div>
    </Panel>
  )
}
