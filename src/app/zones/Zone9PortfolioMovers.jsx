import { Trophy } from 'lucide-react'
import { formatPct, formatSigned, trendClass } from '../../core/lib/format.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import Panel, { EmptyState } from '../components/ui/Panel.jsx'

// Ranks portfolios by today's change on their live-priced positions. Portfolios that only hold
// hand-typed balances have no price movement to rank and are listed as n/a.
export default function Zone9PortfolioMovers({ className }) {
  const { valuation } = usePortfolioContext()
  const live = valuation.byPortfolio.filter((p) => p.dayChangePct != null).sort((a, b) => b.dayChangePct - a.dayChangePct)
  const idle = valuation.byPortfolio.filter((p) => p.dayChangePct == null)
  const scale = Math.max(0.005, ...live.map((p) => Math.abs(p.dayChangePct)))

  return (
    <Panel title="Top movers · portfolios" icon={Trophy} zone={9} className={className}>
      {live.length === 0 ? (
        <EmptyState icon={Trophy} title="No live positions yet">
          Add live positions to a portfolio (open it in the Portfolios tab and press EDIT) to rank how each account is doing today.
        </EmptyState>
      ) : (
        <ul className="scroll-thin flex-1 space-y-1.5 overflow-y-auto p-3">
          {live.map((p, i) => {
            const up = p.dayChangePct >= 0
            const w = Math.min(100, (Math.abs(p.dayChangePct) / scale) * 100)
            return (
              <li key={p.id} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 truncate">
                    <span className="w-3 text-ink-dim">{i + 1}</span>
                    <span style={{ color: p.accent }}>{p.name}</span>
                  </span>
                  <span className={`tabular-nums ${trendClass(p.dayChange)}`} title={formatSigned(p.dayChange)}>
                    {formatPct(p.dayChangePct)}
                  </span>
                </div>
                <div className="mt-0.5 h-1 w-full bg-line/70">
                  <div className={`h-full ${up ? 'bg-gain' : 'bg-loss'}`} style={{ width: `${w}%`, boxShadow: `0 0 8px ${up ? '#3dffa2' : '#ff4d6a'}` }} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {live.length > 0 && idle.length > 0 && <p className="border-t border-arc/10 px-3 py-1 text-[10px] text-ink-dim">n/a (no live positions): {idle.map((p) => p.name).join(', ')}</p>}
    </Panel>
  )
}
