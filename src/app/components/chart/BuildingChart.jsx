import { FlaskConical, Radio } from 'lucide-react'

// Shown instead of a chart while there is nothing to draw yet (first minutes of a new install, or before the first
// reading in a range). Not a warning: a calm, animated placeholder that says what is happening and when the first line appears.
// The dashed baseline and the sweep are decoration only - no data is implied.
export default function BuildingChart({ title, sub, working = false }) {
  const Icon = working ? FlaskConical : Radio
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden p-2 pt-3" role="status" aria-live="polite">
      <svg className="absolute inset-2 h-[calc(100%-1rem)] w-[calc(100%-1rem)]" preserveAspectRatio="none" viewBox="0 0 600 200" aria-hidden>
        {[0, 1, 2, 3, 4].map((i) => (
          <line key={i} x1="0" x2="600" y1={12 + i * 44} y2={12 + i * 44} stroke="#38e1ff" strokeOpacity="0.07" strokeDasharray="2 6" vectorEffect="non-scaling-stroke" />
        ))}
        <line x1="0" x2="600" y1="100" y2="100" stroke="#38e1ff" strokeOpacity="0.28" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="chart-sweep pointer-events-none absolute inset-y-0 w-1/3" aria-hidden />
      <span className="absolute right-4 top-1/2 -mt-1.5 h-3 w-3" aria-hidden>
        <span className="chart-pulse-html absolute inset-0 rounded-full bg-gain" />
        <span className="absolute inset-[3px] rounded-full bg-gain" />
      </span>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-center">
        <Icon size={18} className={`text-arc/70 ${working ? 'animate-pulse' : ''}`} aria-hidden />
        <p className="text-[11px] tracking-[0.28em] text-arc">{title}</p>
        {sub && <p className="max-w-sm px-4 text-[11px] leading-relaxed text-ink-dim">{sub}</p>}
      </div>
    </div>
  )
}
