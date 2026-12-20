import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, CalendarDays } from 'lucide-react'
import { formatDate } from '../../core/lib/format.js'
import { useMarketData } from '../context/MarketDataContext.jsx'
import Panel, { EmptyState } from '../components/ui/Panel.jsx'

// Earnings calls and dividend dates for the tickers you hold or watch - nothing else. One line per event, grouped by day.
const KIND = {
  earnings: { group: 'earnings', label: 'Earnings call', tag: 'EARN', tone: 'text-arc' },
  'ex-dividend': { group: 'dividends', label: 'Ex-dividend date', tag: 'EX-DIV', tone: 'text-warn' },
  payout: { group: 'dividends', label: 'Dividend payout', tag: 'PAYOUT', tone: 'text-gain' },
}
const FILTERS = [['all', 'ALL'], ['earnings', 'EARN'], ['dividends', 'DIV']]
const SESSION = { 'before open': 'PRE', 'after close': 'POST' }

const localDay = (ts) => new Date(ts).toLocaleDateString('en-CA') // YYYY-MM-DD in the viewer's timezone

function dayLabel(dayKey, nowTs) {
  const diff = Math.round((Date.parse(`${dayKey}T00:00:00`) - Date.parse(`${localDay(nowTs)}T00:00:00`)) / 86_400_000)
  const text = formatDate(`${dayKey}T12:00:00`, { weekday: 'short', day: 'numeric', month: 'short' })
  return { text, rel: diff === 0 ? 'TODAY' : diff === 1 ? 'TOMORROW' : diff > 1 ? `in ${diff}d` : '' }
}

// The right-hand cell: "PRE · EPS 1.20" for earnings, "0.65 USD" for dividends. (Parsed from the feed's detail text.)
function detailOf(e) {
  if (e.kind === 'earnings') {
    const eps = /EPS est\.\s*(\S+)/.exec(e.detail ?? '')?.[1]
    return [SESSION[e.session], eps && `EPS ${eps}`].filter(Boolean).join(' · ')
  }
  const m = /^([\d.]+)\s+(\S+?)\/share/.exec(e.detail ?? '')
  return m ? `${m[1]} ${m[2]}` : (e.detail ?? '')
}

export default function Zone10Events({ className }) {
  const { events, held, tracked } = useMarketData()
  const [filter, setFilter] = useState('all')
  const [nowTs, setNowTs] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNowTs(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  // The fetch already only asks for tracked tickers; filtering again here keeps a stale cache from ever showing others.
  const all = useMemo(() => {
    const startOfToday = Date.parse(`${localDay(nowTs)}T00:00:00`)
    return (events.data?.events ?? [])
      .filter((e) => tracked.has(e.symbol))
      .map((e) => ({ ...e, ts: Date.parse(`${e.date}T12:00:00`), group: KIND[e.kind].group }))
      .filter((e) => e.ts >= startOfToday)
      .sort((a, b) => a.ts - b.ts || a.symbol.localeCompare(b.symbol))
  }, [events.data, tracked, nowTs])

  const shown = useMemo(() => all.filter((e) => filter === 'all' || e.group === filter), [all, filter])
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([id]) => [id, id === 'all' ? all.length : all.filter((e) => e.group === id).length])), [all])

  const days = useMemo(() => {
    const map = new Map()
    for (const e of shown) {
      const k = localDay(e.ts)
      if (!map.has(k)) map.set(k, [])
      map.get(k).push(e)
    }
    return [...map.entries()]
  }, [shown])

  const tabs = (
    <div className="flex" role="tablist" aria-label="Event type" title="Earnings and dividend dates for your holdings and watchlist (US-listed tickers, Nasdaq calendars)">
      {FILTERS.map(([id, label]) => (
        <button key={id} type="button" role="tab" aria-selected={filter === id} onClick={() => setFilter(id)} className={`px-1.5 py-0.5 text-[10px] tracking-widest transition-colors ${filter === id ? 'bg-arc/20 text-arc' : 'text-ink-dim hover:text-arc'}`}>
          {label}
          <span className="ml-0.5 text-[9px] opacity-60">{counts[id]}</span>
        </button>
      ))}
    </div>
  )

  const settled = events.status !== 'loading' && events.status !== 'error'

  return (
    <Panel title="Events" icon={CalendarDays} zone={10} actions={tabs} className={className}>
      {events.status === 'loading' && <EmptyState>Scanning earnings and dividend calendars…</EmptyState>}
      {events.status === 'error' && (
        <EmptyState icon={AlertTriangle} title="Calendars unavailable">
          {events.error}
        </EmptyState>
      )}
      {settled && shown.length === 0 && (
        <EmptyState icon={CalendarDays} title="Nothing scheduled">
          No {filter === 'all' ? '' : `${FILTERS.find(([id]) => id === filter)[1].toLowerCase()} `}events in the next two weeks for your holdings and watchlist (US-listed tickers only).
        </EmptyState>
      )}

      {shown.length > 0 && (
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          {days.map(([key, list]) => {
            const d = dayLabel(key, nowTs)
            return (
              <section key={key}>
                <h3 className="sticky top-0 z-10 flex items-baseline justify-between bg-panel/95 px-3 py-px text-[9px] uppercase leading-4 tracking-[0.18em] text-ink-dim backdrop-blur">
                  <span>{d.text}</span>
                  {d.rel && <span className={d.rel === 'TODAY' ? 'text-arc' : ''}>{d.rel}</span>}
                </h3>
                <ul>
                  {list.map((e) => {
                    const K = KIND[e.kind]
                    const detail = detailOf(e)
                    return (
                      <li key={e.id} className="grid grid-cols-[3.4rem_1fr_auto] items-baseline gap-x-2 px-3 py-[2px] text-[11px] leading-4 hover:bg-arc/5" title={`${e.name ?? e.symbol} · ${K.label}${e.detail ? ` · ${e.detail}` : ''}`}>
                        <span className={`text-[9px] tracking-wider ${K.tone}`}>{K.tag}</span>
                        <span className="min-w-0 truncate text-ink">
                          {e.symbol}
                          {held.has(e.symbol) && <span className="ml-1 text-arc" title="You hold this">◆</span>}
                        </span>
                        {detail && <span className="truncate text-[10px] tabular-nums text-ink-dim">{detail}</span>}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}
    </Panel>
  )
}
