import { formatMoney, formatPct, formatShare, formatSigned, trendClass } from '../../core/lib/format.js'
import PositionRows from './PositionRows.jsx'

// One portfolio as a compact row: name, value, share, day change and a hairline share-of-net-worth bar.
// Click to expand the holdings; editing lives inside the expanded part.
export default function PortfolioCard({ data, netWorth, open, onToggle, onEdit }) {
  const def = data // valuation rows carry the account identity: name, note, accent
  const hasDay = data.liveCount > 0
  const share = netWorth > 0 ? data.total / netWorth : 0

  return (
    <article className="border-b border-arc/10">
      <button type="button" onClick={onToggle} aria-expanded={open} title={def.note} className="block w-full px-3 py-2 text-left transition-colors hover:bg-arc/5 focus-visible:outline focus-visible:outline-arc">
        <span className="flex items-baseline justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 truncate text-[11px] uppercase tracking-[0.18em]" style={{ color: def.accent }}>
            <span className={`inline-block text-[9px] text-ink-dim transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden>▸</span>
            {data.name}
          </span>
          <span className="shrink-0 whitespace-nowrap text-sm tabular-nums text-ink">{formatMoney(data.total)}</span>
        </span>
        <span className="mt-0.5 flex items-center justify-between text-[11px] tabular-nums text-ink-dim">
          <span>{data.total > 0 ? formatShare(share) : 'empty'}</span>
          <span className={hasDay ? trendClass(data.dayChange) : ''}>{hasDay ? `${formatPct(data.dayChangePct)} today` : ''}</span>
        </span>
        <span className="mt-1.5 block h-px bg-line" aria-hidden>
          <span className="block h-px" style={{ width: `${Math.min(100, share * 100)}%`, background: def.accent, boxShadow: `0 0 6px ${def.accent}` }} />
        </span>
      </button>

      {open && (
        <div className="border-t border-arc/10 bg-black/20">
          {data.trackedCount > 0 ? (
            <PositionRows positions={data.positions} />
          ) : (
            <p className="px-3 py-2 text-[11px] text-ink-dim">{data.total > 0 ? 'Balance entered by hand - no individual holdings.' : 'Empty - import or edit to add holdings.'}</p>
          )}
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[10px] text-ink-dim">
            <span>
              {hasDay && <span className={trendClass(data.dayChange)}>{formatSigned(data.dayChange)} today</span>}
              {hasDay && data.costCount > 0 && ' · '}
              {data.costCount > 0 && (
                <span className={trendClass(data.pnl)} title="Against your cost prices, for positions that have one">
                  P&L {formatSigned(data.pnl)} ({formatPct(data.pnlPct)})
                </span>
              )}
              {(data.unpricedCount > 0 || data.staleCount > 0) && <span className="text-warn"> · {data.unpricedCount > 0 ? `${data.unpricedCount} unpriced` : `${data.staleCount} stale`}</span>}
            </span>
            <button type="button" onClick={onEdit} className="border border-line-hi px-2 py-0.5 tracking-widest text-arc hover:border-arc hover:bg-panel-hi focus-visible:outline focus-visible:outline-arc">
              EDIT
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
