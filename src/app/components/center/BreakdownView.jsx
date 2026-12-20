import { useMemo } from 'react'
import { PieChart } from 'lucide-react'
import { BREAKDOWN_GROUPS } from '../../../core/config/views.js'
import { breakdownGroups } from '../../../core/lib/assets.js'
import { formatMoney, formatPct, formatShare, trendClass } from '../../../core/lib/format.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useView } from '../../context/ViewContext.jsx'
import Segmented from '../ui/Segmented.jsx'
import { EmptyState } from '../ui/Panel.jsx'

const OPTIONS = Object.entries(BREAKDOWN_GROUPS).map(([id, { label }]) => ({ id, label }))

// Where the money is: one stacked bar plus a ranked list, grouped by asset class, account or individual holding.
export default function BreakdownView() {
  const { assets, valuation } = usePortfolioContext()
  const { view, actions } = useView()
  const by = view.breakdown.by
  const groups = useMemo(() => breakdownGroups(assets, by), [assets, by])
  const total = groups.reduce((s, g) => s + g.value, 0)
  const top = groups[0]?.value ?? 0

  if (!groups.length) {
    return <EmptyState icon={PieChart} title="NOTHING TO BREAK DOWN YET">Add balances or positions to an account, or import a broker file.</EmptyState>
  }

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2 px-4 pt-3">
        <div>
          <p className="glow-text text-2xl tabular-nums text-arc">{formatMoney(total)}</p>
          <p className="text-[11px] text-ink-dim">
            {groups.length} {by === 'class' ? 'asset classes' : by === 'account' ? 'accounts' : 'holdings'}
            {valuation.unpricedCount > 0 && <span className="text-warn"> · {valuation.unpricedCount} unpriced, so this is understated</span>}
          </p>
        </div>
        <Segmented label="Group by" value={by} options={OPTIONS} onChange={actions.setBreakdownBy} idPrefix="bd" />
      </div>

      <div className="mx-4 mt-3 flex h-3 overflow-hidden border border-arc/15" role="img" aria-label={`${BREAKDOWN_GROUPS[by].label} split: ${groups.map((g) => `${g.label} ${formatShare(g.weight)}`).join(', ')}`}>
        {groups.map((g) => (
          <span key={g.id} title={`${g.label} ${formatShare(g.weight)}`} style={{ width: `${g.weight * 100}%`, background: g.color }} className="h-full transition-[width] duration-300" />
        ))}
      </div>

      <ul className="scroll-thin mt-2 min-h-0 flex-1 divide-y divide-arc/5 overflow-y-auto pb-1">
        {groups.map((g) => (
          <li key={g.id} className="px-4 py-1.5 text-xs">
            <div className="flex items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: g.color, boxShadow: `0 0 6px ${g.color}` }} aria-hidden />
                <span className="truncate text-ink">{g.label}</span>
                <span className="shrink-0 text-[10px] text-ink-dim">{g.count} item{g.count === 1 ? '' : 's'}</span>
              </span>
              <span className="flex shrink-0 items-baseline gap-3 tabular-nums">
                {g.dayChangePct != null && <span className={`text-[10px] ${trendClass(g.dayChange)}`}>{formatPct(g.dayChangePct)}</span>}
                <span className="text-ink">{formatMoney(g.value)}</span>
                <span className="w-12 text-right text-ink-dim">{formatShare(g.weight)}</span>
              </span>
            </div>
            <div className="mt-1 h-0.5 bg-arc/10" aria-hidden>
              <div className="h-full transition-[width] duration-300" style={{ width: `${top > 0 ? (g.value / top) * 100 : 0}%`, background: g.color }} />
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
