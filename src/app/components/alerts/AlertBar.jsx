import { useState } from 'react'
import { createPortal } from 'react-dom'
import { BellRing, ExternalLink, Radar, ShieldCheck, SlidersHorizontal, X } from 'lucide-react'
import { platform } from '../../../platform/index.js'
import { CATEGORY_LABEL, SEVERITY_LABEL } from '../../../core/lib/alerts.js'
import { formatDateTime } from '../../../core/lib/format.js'
import { NEWS_SOURCES } from '../../../core/config/newsSources.js'
import { useAlerts } from '../../context/AlertsContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useUi } from '../../context/UiContext.jsx'
import Marquee from '../ui/Marquee.jsx'

const TONE = {
  critical: { text: 'text-loss', dot: 'bg-loss shadow-[0_0_8px_var(--color-loss)]', border: 'border-loss/50' },
  high: { text: 'text-warn', dot: 'bg-warn shadow-[0_0_8px_var(--color-warn)]', border: 'border-warn/50' },
  watch: { text: 'text-arc', dot: 'bg-arc', border: 'border-arc/40' },
}

const ago = (t, now = Date.now()) => {
  const m = Math.max(0, Math.round((now - t) / 60_000))
  return m < 1 ? 'now' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`
}

function Detail({ alert, onClose, onAck, onDismiss }) {
  const tone = TONE[alert.severity]
  return (
    <div className="fixed inset-0 z-[75] flex items-start justify-center bg-black/50 p-4 pt-24 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Alert details" className={`panel w-full max-w-md border ${tone.border}`}>
        <header className="flex items-center justify-between gap-2 border-b border-arc/15 px-4 py-2">
          <span className={`flex items-center gap-2 text-[11px] tracking-[0.22em] ${tone.text}`}>
            <span className={`h-2 w-2 rounded-full ${tone.dot}`} />
            {SEVERITY_LABEL[alert.severity]} · {CATEGORY_LABEL[alert.category]?.toUpperCase()}
          </span>
          <button type="button" onClick={onClose} className="btn-hud p-1" aria-label="Close" autoFocus>
            <X size={14} />
          </button>
        </header>
        <div className="space-y-2 px-4 py-3 text-xs">
          <p className="text-sm leading-snug text-ink">{alert.title}</p>
          {alert.detail && alert.kind !== 'news' && <p className="text-ink-dim">{alert.detail}</p>}
          <p className="text-[11px] text-ink-dim">
            {alert.source} · {formatDateTime(alert.t, { dateStyle: 'medium', timeStyle: 'short' })} ({ago(alert.t)})
          </p>
          {alert.kind === 'news' && <p className="text-[10px] leading-snug text-ink-dim">Flagged by keyword rules over public headlines - check the source; automated matching can misread a headline.</p>}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-arc/15 px-4 py-2">
          {alert.url ? (
            <a
              href={alert.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (platform.isDesktop) {
                  e.preventDefault()
                  platform.openExternal(alert.url)
                }
              }}
              className="btn-hud flex items-center gap-1.5 px-2.5 py-1 text-[11px] tracking-widest"
            >
              <ExternalLink size={12} aria-hidden /> READ SOURCE
            </a>
          ) : (
            <span />
          )}
          <span className="flex gap-2">
            <button type="button" onClick={onAck} className="btn-hud px-2.5 py-1 text-[11px] tracking-widest">
              ACKNOWLEDGE
            </button>
            <button type="button" onClick={onDismiss} className="border border-line-hi px-2.5 py-1 text-[11px] tracking-widest text-ink-dim hover:border-loss/50 hover:text-loss">
              DISMISS
            </button>
          </span>
        </footer>
      </div>
    </div>
  )
}

// The alert strip in the top bar: a status chip, a ticker of active warnings (scrolls when there is more than fits), and controls.
// Critical, unacknowledged alerts flash the whole bar red until they are acknowledged.
export default function AlertBar() {
  const { enabled, alerts, level, unacked, lastCheck, sources, acknowledge, dismiss } = useAlerts()
  const { settings } = useSettings()
  const { setSettingsOpen, setSettingsTab } = useUi()
  const [openId, setOpenId] = useState(null)
  if (!enabled) return null

  const flashing = unacked.length > 0
  const open = alerts.find((a) => a.id === openId)
  const feeds = NEWS_SOURCES.filter((s) => settings.newsSources[s.id]).length
  const chip =
    level === 'alert'
      ? { label: 'ALERT', cls: 'text-loss border-loss/50', Icon: BellRing }
      : level === 'watch'
        ? { label: 'WATCH', cls: 'text-warn border-warn/50', Icon: BellRing }
        : { label: 'ALL CLEAR', cls: 'text-gain border-gain/30', Icon: ShieldCheck }

  return (
    <div className="alert-bar flex items-center gap-3 border-t border-arc/15 px-4 py-1 text-[11px]" data-level={level} data-flash={flashing} role="region" aria-label="Macro and market alerts">
      <span className={`flex shrink-0 items-center gap-1.5 border px-2 py-0.5 tracking-[0.2em] ${chip.cls} ${flashing ? 'alert-chip-blink' : ''}`} role={flashing ? 'alert' : 'status'}>
        <chip.Icon size={12} aria-hidden />
        {chip.label}
        {alerts.length > 0 && <span className="tabular-nums opacity-80">{alerts.length}</span>}
      </span>

      {alerts.length === 0 ? (
        <p className="flex min-w-0 flex-1 items-center gap-2 truncate text-ink-dim">
          <Radar size={12} className="alert-radar shrink-0 text-arc/70" aria-hidden />
          <span className="truncate">
            Watching {feeds} news feed{feeds === 1 ? '' : 's'} and the major indices, VIX and commodities for market shocks, closed trade routes and supply-chain disruptions
            {lastCheck && ` · last check ${new Date(lastCheck).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`}
            {sources.news === 'error' && <span className="text-warn"> · news feeds unreachable</span>}
          </span>
        </p>
      ) : (
        <Marquee className="min-w-0 flex-1">
          {alerts.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                acknowledge([a.id])
                setOpenId(a.id)
              }}
              className="group flex items-center gap-2 px-4 py-0.5 text-left transition-colors hover:bg-white/5"
              title="Details"
            >
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${TONE[a.severity].dot}`} />
              <span className={`tracking-[0.16em] ${TONE[a.severity].text}`}>{SEVERITY_LABEL[a.severity]}</span>
              <span className="text-[10px] uppercase tracking-widest text-ink-dim">{CATEGORY_LABEL[a.category]}</span>
              <span className="text-ink group-hover:text-white">{a.title}</span>
              <span className="text-[10px] text-ink-dim">
                {a.source} · {ago(a.t)}
              </span>
              <span className="pl-4 text-arc/40" aria-hidden>
                ◆
              </span>
            </button>
          ))}
        </Marquee>
      )}

      <span className="flex shrink-0 items-center gap-1.5">
        {flashing && (
          <button type="button" onClick={() => acknowledge(unacked.map((a) => a.id))} className="border border-loss/50 px-2 py-0.5 text-[10px] tracking-widest text-loss hover:bg-loss/15">
            ACK
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setSettingsTab('alerts')
            setSettingsOpen(true)
          }}
          className="p-1 text-ink-dim transition-colors hover:text-arc"
          aria-label="Alert settings"
          title="Alert settings"
        >
          <SlidersHorizontal size={12} />
        </button>
      </span>

      {/* Portalled: the top bar is a blurred panel, which would clip a fixed-position dialog and turn it into a bar-sized box. */}
      {open &&
        createPortal(
        <Detail
          alert={open}
          onClose={() => setOpenId(null)}
          onAck={() => {
            acknowledge([open.id])
            setOpenId(null)
          }}
          onDismiss={() => {
            dismiss(open.id)
            setOpenId(null)
          }}
        />,
          document.body,
        )}
    </div>
  )
}
