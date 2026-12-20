import { Globe2 } from 'lucide-react'
import { useClock } from '../hooks/useClock.js'
import { formatDuration, marketStatus } from '../../core/lib/markets.js'
import { useSettings } from '../context/SettingsContext.jsx'
import Panel from '../components/ui/Panel.jsx'

// Every exchange at a glance: a card grid sized to its content, so nothing here ever scrolls.
function Tile({ name, open, note, time }) {
  return (
    <li className="flex flex-col justify-center gap-0.5 px-3 py-1.5">
      <span className="flex items-center gap-2 text-xs text-ink">
        <span className={`h-2 w-2 shrink-0 rounded-full ${open ? 'bg-gain shadow-[0_0_8px_var(--color-gain)]' : 'bg-line-hi'}`} />
        <span className="truncate">{name}</span>
        {time && <span className="ml-auto hidden text-[10px] tabular-nums text-ink-dim xl:inline">{time}</span>}
      </span>
      <span className="pl-4 text-[11px] tabular-nums">
        <span className={open ? 'text-gain' : 'text-ink-dim'}>{open ? 'OPEN' : 'CLOSED'}</span>
        <span className="text-ink-dim"> · {note}</span>
      </span>
    </li>
  )
}

export default function Zone4Markets({ className }) {
  const now = useClock() // re-evaluated every second; cheap, and keeps countdowns accurate
  const { settings } = useSettings()
  const rows = marketStatus(now, settings.exchanges)

  return (
    <Panel title="Market status" icon={Globe2} zone={4} className={className}>
      <ul className="grid flex-1 grid-cols-2 content-center md:grid-cols-3 lg:grid-cols-2 [&>li]:border-b [&>li]:border-arc/10">
        {rows.map((m) => (
          <Tile key={m.id} name={m.name} open={m.open} time={m.localTime} note={`${m.open ? 'closes' : 'opens'} ${formatDuration(m.minutesToChange)}`} />
        ))}
        <Tile name="Crypto" open note="24/7" />
      </ul>
      <p className="border-t border-arc/10 px-3 py-1 text-[10px] text-ink-dim">Regular hours, local exchange time; holidays not included.</p>
    </Panel>
  )
}
