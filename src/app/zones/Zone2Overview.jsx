import { Wallet } from 'lucide-react'
import { CLASS_META } from '../../core/config/portfolios.js'
import { formatMoney, formatPct, formatShare, formatSigned, trendClass } from '../../core/lib/format.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { useUi } from '../context/UiContext.jsx'
import AllocationBar from '../components/AllocationBar.jsx'
import Panel from '../components/ui/Panel.jsx'

export default function Zone2Overview({ className }) {
  const { valuation: v } = usePortfolioContext()
  const { openImport } = useUi()
  const hasDay = v.liveCount > 0

  return (
    <Panel title="Net worth" icon={Wallet} zone={2} className={className}>
      <div className="flex flex-1 flex-col justify-between gap-3 p-4">
        <div>
          <p className="glow-text text-3xl tabular-nums text-arc xl:text-4xl">{formatMoney(v.netWorth)}</p>
          <p className={`mt-1 text-xs ${hasDay ? trendClass(v.dayChange) : 'text-ink-dim'}`}>
            {hasDay ? `${formatSigned(v.dayChange)} (${formatPct(v.dayChangePct)}) today · on live-priced positions` : 'Day change: needs live-priced positions (file snapshots have none)'}
          </p>
          {v.netWorth === 0 && (
            <button type="button" onClick={openImport} className="btn-hud mt-2 px-3 py-1.5 text-xs tracking-widest">
              IMPORT YOUR PORTFOLIOS
            </button>
          )}
        </div>

        <div className="space-y-2">
          <AllocationBar
            height="h-2"
            segments={v.allocation.map((a) => ({ key: a.assetClass, value: a.value, color: CLASS_META[a.assetClass].color, label: CLASS_META[a.assetClass].label }))}
          />
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
            {v.allocation.map((a) => (
              <li key={a.assetClass}>
                <p className="flex items-center gap-1.5 text-ink-dim">
                  <span className="inline-block h-2 w-2" style={{ background: CLASS_META[a.assetClass].color }} />
                  {CLASS_META[a.assetClass].label}
                </p>
                <p className="tabular-nums text-ink">
                  {formatMoney(a.value)} <span className="text-ink-dim">{formatShare(a.weight)}</span>
                </p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Panel>
  )
}
