import { RefreshCw, Settings } from 'lucide-react'
import { useMarketData } from '../context/MarketDataContext.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { useUi } from '../context/UiContext.jsx'
import { formatDate } from '../../core/lib/format.js'
import { useClock } from '../hooks/useClock.js'
import AlertBar from '../components/alerts/AlertBar.jsx'
import MailBell from '../components/mail/MailBell.jsx'
import { useAlerts } from '../context/AlertsContext.jsx'
import { useSystemStatus } from '../hooks/useSystemStatus.js'
import Panel from '../components/ui/Panel.jsx'

const LEVEL = {
  online: { dot: 'bg-gain shadow-[0_0_10px_var(--color-gain)]', text: 'text-gain' },
  degraded: { dot: 'bg-warn shadow-[0_0_10px_var(--color-warn)]', text: 'text-warn' },
  offline: { dot: 'bg-loss shadow-[0_0_10px_var(--color-loss)]', text: 'text-loss' },
}

// Analog clock face next to the digital readout. The hands snap to the current time (no CSS transition: it would spin a hand backwards at 12).
function AnalogClock({ now }) {
  const s = now.getSeconds()
  const m = now.getMinutes() + s / 60
  const h = (now.getHours() % 12) + m / 60
  const hand = (deg, len, w, color) => (
    <line x1="20" y1="20" x2="20" y2={20 - len} stroke={color} strokeWidth={w} strokeLinecap="round" transform={`rotate(${deg} 20 20)`} />
  )
  return (
    <svg width="38" height="38" viewBox="0 0 40 40" aria-hidden className="shrink-0 drop-shadow-[0_0_6px_rgb(56_225_255/0.5)]">
      <circle cx="20" cy="20" r="18" fill="none" stroke="var(--color-arc)" strokeOpacity="0.5" />
      {Array.from({ length: 12 }, (_, i) => (
        <line key={i} x1="20" y1="3.5" x2="20" y2={i % 3 === 0 ? 6.5 : 5} stroke="var(--color-arc)" strokeOpacity="0.7" transform={`rotate(${i * 30} 20 20)`} />
      ))}
      {hand(h * 30, 9, 1.8, 'var(--color-ink)')}
      {hand(m * 6, 13, 1.2, 'var(--color-ink)')}
      {hand(s * 6, 15, 0.8, 'var(--color-loss)')}
      <circle cx="20" cy="20" r="1.6" fill="var(--color-arc)" />
    </svg>
  )
}

export default function Zone1TopBar({ className }) {
  const now = useClock()
  const { settings } = useSettings()
  const { setSettingsOpen } = useUi()
  const { refreshAll } = useMarketData()
  const status = useSystemStatus()
  const { unacked } = useAlerts()
  const lv = LEVEL[status.level]

  // en-GB / en-US give HH:MM:SS with colons in every locale (some locales print 19.29.10); the date follows your format.
  const time = now.toLocaleTimeString(settings.clock24h ? 'en-GB' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: settings.showSeconds ? '2-digit' : undefined,
    hour12: !settings.clock24h,
  })
  const date = formatDate(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <Panel bare zone={1} className={`${className} ${unacked.length ? 'panel-alert' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2 lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 lg:flex-nowrap lg:whitespace-nowrap">
          <h1 className="glow-text text-lg tracking-[0.35em] text-arc">J.A.R.V.I.S.</h1>
          <span className={`flex items-center gap-2 border border-arc/15 px-2 py-1 text-[11px] tracking-widest ${lv.text}`} title={status.detail}>
            <span className={`h-2 w-2 rounded-full animate-pulse ${lv.dot}`} />
            JARVIS {status.label}
          </span>
        </div>

        <div className="order-last flex w-full items-center justify-center gap-3 lg:order-none lg:w-auto">
          <AnalogClock now={now} />
          <div className="text-center leading-tight">
            <p className="glow-text whitespace-nowrap text-2xl tabular-nums tracking-[0.12em] text-ink" aria-label="Current time">
              {time}
            </p>
            <p className="whitespace-nowrap text-[11px] uppercase tracking-[0.2em] text-ink-dim">{date}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 lg:justify-end">
          {settings.mail.show && <MailBell />}
          <button type="button" onClick={refreshAll} className="btn-hud p-2" aria-label="Refresh all feeds" title="Refresh all feeds">
            <RefreshCw size={16} />
          </button>
          <button type="button" onClick={() => setSettingsOpen(true)} className="btn-hud flex items-center gap-2 px-3 py-2 text-xs tracking-widest">
            <Settings size={16} />
            SETTINGS
          </button>
        </div>
      </div>
      <AlertBar />
    </Panel>
  )
}
