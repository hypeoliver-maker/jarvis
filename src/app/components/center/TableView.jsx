import { useMemo } from 'react'
import { ArrowDown, ArrowUp, Table2 } from 'lucide-react'
import { ASSET_CLASSES, CLASS_META } from '../../../core/config/portfolios.js'
import { TABLE_SORTS } from '../../../core/config/views.js'
import { filterRows, resolveAccount, sortRows, summarizeRows } from '../../../core/lib/assets.js'
import { formatMoney, formatNumber, formatPct, formatShare, formatSigned, trendClass } from '../../../core/lib/format.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useView } from '../../context/ViewContext.jsx'
import { Chip, GhostButton, inputBase } from '../ui/Controls.jsx'
import { EmptyState } from '../ui/Panel.jsx'

// Every position and balance across all accounts as one sortable, filterable table. The columns that do not fit in a narrow
// panel drop out by the panel's own width (container queries), not the window's, so the layout holds at any grid size.
const COLUMNS = [
  { key: 'name', sort: 'name', cls: '' },
  { key: 'account', sort: 'account', cls: 'hidden @md:table-cell' },
  { key: 'class', sort: 'class', cls: 'hidden @2xl:table-cell' },
  { key: 'value', sort: 'value', cls: 'text-right', head: 'Value' },
  { key: 'share', sort: null, cls: 'hidden text-right @xl:table-cell', head: 'Share' },
  { key: 'day', sort: 'day', cls: 'text-right' },
  { key: 'pnl', sort: 'pnl', cls: 'hidden text-right @2xl:table-cell' },
]

const qty = (q) => formatNumber(q, { maximumFractionDigits: 8 })

export default function TableView() {
  const { portfolios, assets, valuation } = usePortfolioContext()
  const { view, actions } = useView()
  const { sort, dir, assetClass } = view.table
  const account = resolveAccount(view.table.account, portfolios)

  const rows = useMemo(() => sortRows(filterRows(assets, { account, assetClass }), { sort, dir }), [assets, account, assetClass, sort, dir])
  const totals = useMemo(() => summarizeRows(rows), [rows])
  const filtered = account !== 'all' || assetClass !== 'all'

  const filters = (
    <div className="flex flex-wrap items-center gap-2 px-3 pt-2.5">
      <select
        aria-label="Filter by account"
        value={account}
        onChange={(e) => actions.setTable({ account: e.target.value })}
        className={`${inputBase} max-w-[12rem] py-1`}
      >
        <option value="all">All accounts</option>
        {portfolios.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by asset class">
        <Chip active={assetClass === 'all'} onClick={() => actions.setTable({ assetClass: 'all' })}>
          All
        </Chip>
        {ASSET_CLASSES.map((c) => (
          <Chip key={c} active={assetClass === c} onClick={() => actions.setTable({ assetClass: assetClass === c ? 'all' : c })}>
            {CLASS_META[c].label}
          </Chip>
        ))}
      </div>
    </div>
  )

  if (!assets.length) {
    return <EmptyState icon={Table2} title="NOTHING TO LIST YET">Add balances or positions to an account, or import a broker file, and every holding shows up here.</EmptyState>
  }

  return (
    <>
      {filters}
      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3">
          <EmptyState icon={Table2} title="NOTHING MATCHES">No holding fits the current filters.</EmptyState>
          <GhostButton onClick={() => actions.setTable({ account: 'all', assetClass: 'all' })}>CLEAR FILTERS</GhostButton>
        </div>
      ) : (
        <div className="@container scroll-thin mt-2 min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-panel">
              <tr className="border-b border-arc/15 text-[10px] uppercase tracking-[0.15em] text-ink-dim">
                {COLUMNS.map((c) => {
                  const active = c.sort && sort === c.sort
                  const label = c.head ?? TABLE_SORTS[c.sort]?.label
                  return (
                    <th key={c.key} scope="col" aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : c.sort ? 'none' : undefined} className={`px-3 py-1.5 font-normal ${c.key === 'name' ? 'text-left' : ''} ${c.cls}`}>
                      {c.sort ? (
                        <button type="button" onClick={() => actions.sortTable(c.sort)} className={`inline-flex items-center gap-1 uppercase tracking-[0.15em] transition-colors hover:text-arc ${active ? 'text-arc' : ''}`}>
                          {label}
                          {active && (dir === 'asc' ? <ArrowUp size={10} aria-hidden /> : <ArrowDown size={10} aria-hidden />)}
                        </button>
                      ) : (
                        label
                      )}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const meta = CLASS_META[r.assetClass]
                const tip = [r.name, r.provider && r.kind === 'position' && `source: ${r.provider}`, r.quantity != null && r.priced && `${qty(r.quantity)} × ${qty(r.price)} ${r.priceCurrency}`].filter(Boolean).join(' · ')
                return (
                  <tr key={r.id} className="border-b border-arc/5 transition-colors hover:bg-arc/5" title={tip}>
                    <td className="max-w-0 px-3 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-ink">{r.symbol ?? r.name}</span>
                        {r.stale && <span className="text-[9px] tracking-widest text-warn" title="Provider failed - showing the last good price">STALE</span>}
                        {r.unresolved && <span className="text-[9px] tracking-widest text-warn" title={`Not matched to live market data: ${r.unresolved}`}>UNRESOLVED</span>}
                      </div>
                      <div className="truncate text-[10px] text-ink-dim @md:hidden">{r.account}</div>
                      {r.symbol && r.name !== r.symbol && <div className="hidden truncate text-[10px] text-ink-dim @md:block">{r.name}</div>}
                    </td>
                    <td className="hidden max-w-0 px-3 py-1.5 @md:table-cell">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: r.accent ?? meta?.color }} aria-hidden />
                        <span className="truncate text-ink-dim">{r.account}</span>
                      </span>
                    </td>
                    <td className="hidden px-3 py-1.5 text-ink-dim @2xl:table-cell">{meta?.label ?? r.assetClass}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-ink">{r.priced ? formatMoney(r.value) : <span className="text-warn">no price</span>}</td>
                    <td className="hidden px-3 py-1.5 text-right tabular-nums text-ink-dim @xl:table-cell">{valuation.netWorth > 0 && r.value > 0 ? formatShare(r.value / valuation.netWorth) : '-'}</td>
                    <td className={`px-3 py-1.5 text-right tabular-nums ${r.dayChangePct != null && r.live ? trendClass(r.dayChangePct) : 'text-ink-dim'}`}>{r.live && r.dayChangePct != null ? formatPct(r.dayChangePct) : '-'}</td>
                    <td className={`hidden px-3 py-1.5 text-right tabular-nums @2xl:table-cell ${r.pnlPct != null ? trendClass(r.pnl) : 'text-ink-dim'}`} title={r.pnl != null ? `${formatSigned(r.pnl)} vs cost` : 'No cost basis (imported files carry one; typed balances do not)'}>
                      {r.pnlPct != null ? formatPct(r.pnlPct) : '-'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 border-t border-arc/10 px-3 py-1.5 text-[11px] text-ink-dim">
        <span>
          {totals.count} row{totals.count === 1 ? '' : 's'}
          {filtered && ' (filtered)'}
        </span>
        <span className="tabular-nums">
          <span className="text-ink">{formatMoney(totals.value)}</span>
          {totals.dayChangePct != null && (
            <span className={`ml-3 ${trendClass(totals.dayChange)}`}>
              {formatSigned(totals.dayChange)} ({formatPct(totals.dayChangePct)}) today
            </span>
          )}
        </span>
      </div>
    </>
  )
}
