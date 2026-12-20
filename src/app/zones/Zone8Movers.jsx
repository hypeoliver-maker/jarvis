import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, Pause, Play, TrendingUp } from 'lucide-react'
import { platform } from '../../platform/index.js'
import { formatNumber } from '../../core/lib/format.js'
import { ALL_SECTORS } from '../../core/config/sectors.js'
import { useMarketData } from '../context/MarketDataContext.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { useSectorMovers } from '../hooks/useSectorMovers.js'
import AutoScroll from '../components/ui/AutoScroll.jsx'
import Panel, { EmptyState } from '../components/ui/Panel.jsx'

const KEY = 'jarvis.movers.sector.v1'
const AUTO_MS = 20_000
const pct = (r) => `${r > 0 ? '+' : ''}${(r * 100).toFixed(2)}%`

function loadSector() {
  try {
    const id = platform.storage.getItem(KEY)
    return ALL_SECTORS.some((s) => s.id === id) ? id : ALL_SECTORS[0].id
  } catch {
    return ALL_SECTORS[0].id
  }
}

// Top movers by sector/industry. Sectors rotate on their own and each list scrolls continuously; hover pauses both.
// Cycle by hand with the arrows or a chip.
export default function Zone8Movers({ className }) {
  const { movers, held } = useMarketData()
  const { settings } = useSettings()
  const [sectorId, setSectorId] = useState(loadSector)
  const [auto, setAuto] = useState(true)
  const chipsRef = useRef(null)
  const hovered = useRef(false)

  const sector = ALL_SECTORS.find((s) => s.id === sectorId) ?? ALL_SECTORS[0]
  const remote = useSectorMovers(sector, settings.refreshSec * 1000)

  const go = (delta) => setSectorId((id) => ALL_SECTORS[(ALL_SECTORS.findIndex((s) => s.id === id) + delta + ALL_SECTORS.length) % ALL_SECTORS.length].id)

  useEffect(() => {
    try {
      platform.storage.setItem(KEY, sectorId)
    } catch {
      /* not critical */
    }
    chipsRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' })
  }, [sectorId])

  useEffect(() => {
    if (!auto) return
    const id = setInterval(() => !document.hidden && !hovered.current && go(1), AUTO_MS)
    return () => clearInterval(id)
  }, [auto])

  // The watchlist comes from the shared market feed; every other sector from its own on-demand fetch.
  const view = useMemo(() => {
    if (sector.id === 'watchlist') {
      const rows = (movers.data?.rows ?? []).map((r) => ({ symbol: r.symbol, name: r.name, price: r.price, currency: r.currency, changePct: r.changePct }))
      return { status: movers.status === 'ready' || movers.status === 'stale' ? 'ready' : movers.status, rows, missing: movers.data?.missing ?? 0, error: movers.error }
    }
    return remote
  }, [sector.id, movers, remote])

  const rows = view?.rows ?? []
  const avg = rows.length ? rows.reduce((s, r) => s + r.changePct, 0) / rows.length : 0
  const up = rows.filter((r) => r.changePct > 0).length
  const scale = Math.max(0.005, ...rows.map((r) => Math.abs(r.changePct)))

  const controls = (
    <div className="flex items-center gap-0.5">
      <button type="button" onClick={() => go(-1)} className="p-0.5 text-ink-dim hover:text-arc" aria-label="Previous sector"><ChevronLeft size={15} /></button>
      <button type="button" onClick={() => go(1)} className="p-0.5 text-ink-dim hover:text-arc" aria-label="Next sector"><ChevronRight size={15} /></button>
      <button type="button" onClick={() => setAuto((a) => !a)} className={`p-0.5 ${auto ? 'text-arc' : 'text-ink-dim hover:text-arc'}`} aria-pressed={auto} aria-label={auto ? 'Stop auto-cycling' : 'Auto-cycle sectors'} title={auto ? 'Auto-cycling every 20 s' : 'Auto-cycle sectors'}>
        {auto ? <Pause size={13} /> : <Play size={13} />}
      </button>
    </div>
  )

  return (
    <Panel title="Top movers" icon={TrendingUp} zone={8} actions={controls} className={className} live>
      <div className="flex min-h-0 flex-1 flex-col" onMouseEnter={() => (hovered.current = true)} onMouseLeave={() => (hovered.current = false)}>
        <div
          ref={chipsRef}
          role="tablist"
          aria-label="Sectors"
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') (e.preventDefault(), go(1))
            if (e.key === 'ArrowLeft') (e.preventDefault(), go(-1))
          }}
          className="scroll-thin flex shrink-0 gap-1 overflow-x-auto border-b border-arc/10 px-2 py-1.5"
        >
          {ALL_SECTORS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={s.id === sectorId}
              tabIndex={s.id === sectorId ? 0 : -1}
              onClick={() => setSectorId(s.id)}
              className={`shrink-0 border px-2 py-0.5 text-[10px] uppercase tracking-widest transition-colors ${s.id === sectorId ? 'border-arc bg-arc/15 text-arc shadow-[0_0_10px_rgb(56_225_255/0.3)]' : 'border-transparent text-ink-dim hover:text-arc'}`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {view?.status === 'loading' && !rows.length && <EmptyState>Loading {sector.label.toLowerCase()}…</EmptyState>}
        {view?.status === 'error' && !rows.length && (
          <EmptyState icon={AlertTriangle} title="Quotes unavailable">
            {view.error}
          </EmptyState>
        )}
        {rows.length > 0 && (
          <>
            <p className="flex shrink-0 items-center justify-between px-3 pt-1.5 text-[10px] tracking-widest text-ink-dim">
              <span className="uppercase text-ink">{sector.label}</span>
              <span>
                avg <span className={avg >= 0 ? 'text-gain' : 'text-loss'}>{pct(avg)}</span> · {up}↑ {rows.length - up}↓
                {view.status === 'refreshing' && <span className="text-arc"> · updating</span>}
                {view.status === 'stale' && <span className="text-warn"> · stale</span>}
              </span>
            </p>
            <AutoScroll key={sector.id}>
              <ul className="px-3 py-1">
                {rows.map((r) => {
                  const w = Math.min(100, (Math.abs(r.changePct) / scale) * 100)
                  const upRow = r.changePct >= 0
                  return (
                    <li key={r.symbol} className="relative flex items-center justify-between gap-2 py-0.5 text-xs" title={`${r.name} · ${formatNumber(r.price)} ${r.currency}`}>
                      <span className={`absolute inset-y-0.5 left-0 ${upRow ? 'bg-gain/10' : 'bg-loss/10'}`} style={{ width: `${w}%` }} aria-hidden />
                      <span className="relative min-w-0 truncate">
                        <span className="text-ink">{r.symbol.replace(/\.(CO|DE|PA|L|SW|ST)$/, '')}</span>
                        {held.has(r.symbol) && <span className="ml-1 text-arc" title="You hold this">◆</span>}
                        <span className="ml-2 text-[10px] text-ink-dim">{r.name}</span>
                      </span>
                      <span className={`relative tabular-nums ${upRow ? 'text-gain' : 'text-loss'}`}>{pct(r.changePct)}</span>
                    </li>
                  )
                })}
              </ul>
            </AutoScroll>
            {view.missing > 0 && <p className="border-t border-arc/10 px-3 py-0.5 text-[10px] text-ink-dim">{view.missing} ticker{view.missing === 1 ? '' : 's'} unavailable</p>}
          </>
        )}
      </div>
    </Panel>
  )
}
