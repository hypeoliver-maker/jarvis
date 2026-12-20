import { formatDate, formatMoney, formatNumber, formatPct, trendClass } from '../../core/lib/format.js'

const fmtPrice = (p, cur) => `${formatNumber(p, { maximumFractionDigits: p < 1 ? 6 : 2, minimumFractionDigits: p < 100 ? 2 : 0 })} ${cur}`
const fmtQty = (q) => formatNumber(q, { maximumFractionDigits: 8 })
const fmtDay = (t) => formatDate(t, { day: 'numeric', month: 'short' })

// Holdings of one portfolio: symbol + value in the base currency, then quantity x price and today's change. Source and P&L live in
// the tooltip, and freshness in a single small flag, so the list stays quiet.
export default function PositionRows({ positions }) {
  return (
    <ul className="divide-y divide-arc/5">
      {positions.map((p) => {
        const snapshot = p.provider === 'manual' && p.snapshotAt
        const tip = [p.label, p.provider && `source: ${p.provider}`, p.pnlPct != null && `P&L ${formatPct(p.pnlPct)} vs cost`].filter(Boolean).join(' · ')
        return (
          <li key={p.id} className="px-3 py-1 text-xs" title={tip}>
            <div className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-ink">{p.symbol}</span>
                {p.stale && <span className="text-[9px] tracking-widest text-warn" title="Provider failed - showing the last good price">STALE</span>}
                {p.unresolved && <span className="text-[9px] tracking-widest text-warn" title={`Not matched to live market data: ${p.unresolved}`}>UNRESOLVED</span>}
                {snapshot && !p.unresolved && <span className="text-[9px] tracking-widest text-ink-dim" title={`From an imported file (${fmtDay(p.snapshotAt)}), not a live price`}>FILE</span>}
              </span>
              <span className="tabular-nums text-ink">{p.priced ? formatMoney(p.valueBase) : <span className="text-warn">no price</span>}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] text-ink-dim">
              <span className="truncate tabular-nums">{p.priced ? `${fmtQty(p.quantity)} × ${fmtPrice(p.price, p.priceCurrency)}` : `${fmtQty(p.quantity)} units`}</span>
              {p.provider !== 'manual' && <span className={`tabular-nums ${trendClass(p.dayChangePct ?? 0)}`}>{p.dayChangePct != null ? formatPct(p.dayChangePct) : '-'}</span>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
