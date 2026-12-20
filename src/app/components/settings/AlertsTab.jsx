import { useState } from 'react'
import { BellRing, Mail, ShieldAlert } from 'lucide-react'
import { NEWS_SOURCES } from '../../../core/config/newsSources.js'
import { CATEGORY_LABEL } from '../../../core/lib/alerts.js'
import { useAlerts } from '../../context/AlertsContext.jsx'
import { useMail } from '../../context/MailContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import { Field, GhostButton, inputCls, Switch } from '../ui/Controls.jsx'
import Section from './Section.jsx'

const LEVELS = [
  ['critical', 'Critical only (recommended) - invasion or war between major powers, nuclear use, a closed chokepoint, an extreme crash'],
  ['high', 'High and critical - also sharp selloffs, energy and supply shocks, military action'],
  ['watch', 'Everything, including watch-level items'],
]

function MacroAlerts() {
  const { settings, update } = useSettings()
  const { alerts, dismissedCount, restoreDismissed, fireTest, sources } = useAlerts()
  const [note, setNote] = useState('')
  const on = settings.alerts.enabled
  const set = (patch) => update({ alerts: { ...settings.alerts, ...patch } })
  const feeds = NEWS_SOURCES.filter((s) => settings.newsSources[s.id])

  return (
    <Section icon={ShieldAlert} title="Macro & market-crash alerts" aside={<span className={on ? 'text-gain' : 'text-ink-dim'}>{on ? `${alerts.length} ACTIVE` : 'OFF'}</span>}>
      <Switch label="Alert strip" hint="A ticker in the top bar that flashes red when something major hits the wire" checked={on} onChange={(v) => set({ enabled: v })} />
      <Field label="Sensitivity" htmlFor="alert-level">
        <select id="alert-level" className={inputCls} value={settings.alerts.minSeverity} onChange={(e) => set({ minSeverity: e.target.value })} disabled={!on}>
          {LEVELS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <GhostButton
          icon={BellRing}
          onClick={() => {
            fireTest()
            setNote('A test alert is flashing in the top bar. Close Settings to see it; dismiss it there.')
          }}
          disabled={!on}
        >
          FLASH A TEST ALERT
        </GhostButton>
        {dismissedCount > 0 && (
          <GhostButton
            onClick={() => {
              restoreDismissed()
              setNote('Dismissed alerts restored.')
            }}
          >
            RESTORE {dismissedCount} DISMISSED
          </GhostButton>
        )}
      </div>
      {note && <p role="status" className="text-[11px] text-gain">{note}</p>}

      <div className="space-y-1.5 text-[11px] leading-relaxed text-ink-dim">
        <p>
          <span className="text-ink">Watches:</span> {Object.values(CATEGORY_LABEL).join(' · ').toLowerCase()}. Headlines come from {feeds.length ? feeds.map((s) => s.name).join(', ') : 'no news source (enable some in Markets)'}; market shocks from the S&amp;P 500, Nasdaq, Dow, Euro Stoxx 50, Nikkei, VIX and your commodities.
        </p>
        <p>Headlines are matched with keyword rules, so this is an early-warning filter, not a guarantee: it can miss an event or misread a headline. Always check the source. Feed status: news {sources.news}, markets {sources.markets}.</p>
      </div>
    </Section>
  )
}

function MailSection() {
  const { settings, update } = useSettings()
  const mail = useMail()
  return (
    <Section icon={Mail} title="Mail notifications" aside={<span className="border border-warn/40 px-1.5 text-[9px] tracking-widest text-warn">COMING SOON</span>}>
      <Switch label="Show the mail indicator" hint="The envelope in the top bar, with an unread badge once a mailbox is connected" checked={settings.mail.show} onChange={(v) => update({ mail: { show: v } })} />
      <div className="flex items-center justify-between gap-2 border border-arc/15 bg-arc/5 px-3 py-2 text-xs">
        <span>
          <span className="text-ink">{mail.providerLabel}</span>
          <span className="block text-[11px] text-ink-dim">{mail.status === 'connected' ? `Connected · ${mail.unread} unread` : 'Not connected - the integration is not available yet'}</span>
        </span>
        {mail.status === 'connected' ? (
          <GhostButton onClick={mail.disconnect}>DISCONNECT</GhostButton>
        ) : (
          <GhostButton onClick={mail.connect} disabled={!mail.available}>
            CONNECT
          </GhostButton>
        )}
      </div>
      <GhostButton icon={Mail} onClick={mail.preview}>
        PREVIEW A NOTIFICATION
      </GhostButton>
      <p className="text-[11px] leading-relaxed text-ink-dim">
        Planned: read-only Gmail access (sender, subject and first line of unread mail - never message bodies, never sending or deleting) with a pop-up for each new message and an unread badge. Use the preview to see the pop-up design; it is labelled SAMPLE.
      </p>
    </Section>
  )
}

export default function AlertsTab() {
  return (
    <>
      <MacroAlerts />
      <MailSection />
    </>
  )
}
