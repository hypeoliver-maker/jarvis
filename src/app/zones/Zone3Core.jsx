import BrainCanvas from '../components/hud/BrainCanvas.jsx'
import Panel from '../components/ui/Panel.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { useCoreState } from '../hooks/useCoreState.js'
import { useDataHealth } from '../hooks/useDataHealth.js'
import { useReducedMotion } from '../hooks/useReducedMotion.js'

const TONE = { gain: 'var(--color-gain)', warn: 'var(--color-warn)', loss: 'var(--color-loss)', arc: 'var(--color-arc)' }
const DOT = { ok: 'bg-gain', warn: 'bg-warn', bad: 'bg-loss', idle: 'bg-line-hi' }

// Zone 3: the JARVIS brain - a rotating sphere of glowing network lines and data pulses whose behaviour reflects what the app
// is doing - with the live-data health readout: is JARVIS connected and receiving fresh prices right now?
export default function Zone3Core({ className }) {
  const core = useCoreState()
  const health = useDataHealth()
  const { settings } = useSettings()
  const reduced = useReducedMotion()
  const tone = TONE[health.tone]

  return (
    <Panel bare live zone={3} className={className}>
      <div className="relative flex-1" style={{ '--c1': core.c1, '--c2': core.c2 }}>
        <BrainCanvas mode={core.mode} c1={core.c1} c2={core.c2} progress={core.progress} progressAt={core.progressAt} animate={settings.animations && !reduced} />

        <div className="pointer-events-none absolute left-3 top-2 text-[10px] leading-relaxed tracking-[0.25em] text-ink-dim">
          <p>J.A.R.V.I.S</p>
          <ul className="mt-1 space-y-0.5 text-[9px] tracking-[0.18em]" aria-label="Connection checks">
            {health.checks.map((c) => (
              <li key={c.id} className="flex items-center gap-1.5" title={`${c.label}: ${c.text}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${DOT[c.state]}`} />
                {c.label}
              </li>
            ))}
          </ul>
        </div>
        <div className="pointer-events-none absolute right-3 top-2 text-right text-[10px] leading-relaxed tracking-[0.2em] text-ink-dim">
          <p>{core.mode === 'idle' ? 'NEXT SYNC' : core.label}</p>
          <p className="tabular-nums" style={{ color: core.c1 }}>{core.nextIn == null ? '--' : `${core.nextIn}s`}</p>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-2 text-center" role="status" title={health.checks.map((c) => `${c.label}: ${c.text}`).join('\n')}>
          <p key={health.level} className="hud-glitch flex items-center justify-center gap-2 text-sm tracking-[0.45em]" style={{ color: tone, textShadow: `0 0 12px ${tone}` }}>
            <span className={`h-2 w-2 rounded-full ${health.level === 'live' ? 'animate-pulse' : ''}`} style={{ background: tone, boxShadow: `0 0 8px ${tone}` }} />
            {health.label}
          </p>
          <p className="mt-0.5 truncate px-4 text-[10px] tracking-[0.2em] text-ink-dim">{health.detail}</p>
        </div>
      </div>
    </Panel>
  )
}
