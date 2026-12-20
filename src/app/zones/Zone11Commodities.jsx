import { AlertTriangle, Flame } from 'lucide-react'
import { formatNumber, formatPct, trendClass } from '../../core/lib/format.js'
import { useMarketData } from '../context/MarketDataContext.jsx'
import AutoScroll from '../components/ui/AutoScroll.jsx'
import Panel, { EmptyState } from '../components/ui/Panel.jsx'
import Sparkline from '../components/ui/Sparkline.jsx'

// Live commodity futures (Yahoo, USD): price, today's move and the day's shape. Pick which ones in Settings → Markets.
// The list scrolls by itself only when it does not fit, so a short panel still shows everything eventually.
const price = (p) => formatNumber(p, { minimumFractionDigits: 2, maximumFractionDigits: p < 10 ? 3 : 2 })

export default function Zone11Commodities({ className }) {
  const { commodities } = useMarketData()
  const rows = commodities.data?.rows ?? []
  const stale = commodities.status === 'stale'
  const settled = commodities.status !== 'loading' && commodities.status !== 'error'

  return (
    <Panel
      title="Commodities"
      icon={Flame}
      zone={11}
      className={className}
      live
      actions={rows.length > 0 && <span className={`text-[10px] tracking-widest ${stale ? 'text-warn' : 'text-ink-dim'}`}>{stale ? 'STALE' : 'USD · 5D TREND'}</span>}
    >
      {commodities.status === 'loading' && <EmptyState icon={Flame}>Loading commodity prices…</EmptyState>}
      {commodities.status === 'error' && (
        <EmptyState icon={AlertTriangle} title="Commodities unavailable">
          {commodities.error}
        </EmptyState>
      )}
      {settled && rows.length === 0 && <EmptyState icon={Flame}>No commodities selected. Choose some in Settings → Markets.</EmptyState>}
      {rows.length > 0 && (
        <AutoScroll>
          <ul className="divide-y divide-arc/5 px-3">
            {rows.map((c) => (
              <li key={c.id} className="grid grid-cols-[1fr_auto_4.6rem_3.5rem] items-center gap-x-2 py-[5px] text-[11px]" title={`${c.name} · ${price(c.price)} USD per ${c.unit} · previous close ${price(c.prevClose)} · chart: last 5 days`}>
                <span className="min-w-0 truncate text-ink">
                  {c.short}
                  <span className="ml-1 text-[9px] text-ink-dim">/{c.unit}</span>
                </span>
                <Sparkline series={c.series} up={c.series.length > 1 && c.series[c.series.length - 1] >= c.series[0]} />
                <span className="text-right tabular-nums text-ink">{price(c.price)}</span>
                <span className={`text-right tabular-nums ${trendClass(c.changePct)}`}>{formatPct(c.changePct)}</span>
              </li>
            ))}
          </ul>
        </AutoScroll>
      )}
      {commodities.data?.missing > 0 && <p className="border-t border-arc/10 px-3 py-0.5 text-[10px] text-ink-dim">{commodities.data.missing} unavailable</p>}
    </Panel>
  )
}
