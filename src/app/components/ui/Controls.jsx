// Small form controls shared by the Settings drawer and the setup wizard, so both look and behave the same.

// inputBase has no width so it can be combined with a fixed one (w-40, flex-1...); inputCls is the full-width default.
export const inputBase = 'border border-line-hi bg-void px-2 py-1.5 text-xs text-ink placeholder:text-ink-dim/50 focus:border-arc focus:outline-none'
export const inputCls = `w-full ${inputBase}`
const labelCls = 'block text-[10px] uppercase tracking-[0.2em] text-ink-dim'

/** A labelled control with optional helper text. `htmlFor` must match the control's id. */
export function Field({ label, htmlFor, hint, children, className = '' }) {
  return (
    <div className={className}>
      <label htmlFor={htmlFor} className={`${labelCls} mb-1`}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[11px] leading-snug text-ink-dim">{hint}</p>}
    </div>
  )
}

export function Switch({ label, hint, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-xs">
      <span>
        <span className="text-ink">{label}</span>
        {hint && <span className="block text-[11px] leading-snug text-ink-dim">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span className="relative h-5 w-9 shrink-0 border border-line-hi bg-void transition-colors peer-checked:border-arc peer-checked:bg-arc/25 peer-focus-visible:outline peer-focus-visible:outline-arc after:absolute after:left-0.5 after:top-0.5 after:h-3.5 after:w-3.5 after:bg-ink-dim after:transition-all peer-checked:after:left-[1.1rem] peer-checked:after:bg-arc" />
    </label>
  )
}

/** A chip that toggles on/off (multi-select). */
export function Chip({ active, onClick, children, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={`border px-2 py-1 text-[11px] tracking-wide transition-colors ${active ? 'border-arc bg-arc/15 text-arc' : 'border-line-hi text-ink-dim hover:border-arc/60 hover:text-ink'}`}
    >
      {children}
    </button>
  )
}

export function DangerButton({ icon: Icon, children, ...props }) {
  return (
    <button type="button" className="flex items-center gap-1.5 border border-loss/40 px-3 py-1.5 text-[11px] tracking-widest text-loss transition-colors hover:bg-loss/10" {...props}>
      {Icon && <Icon size={13} aria-hidden />}
      {children}
    </button>
  )
}

export function GhostButton({ icon: Icon, children, ...props }) {
  return (
    <button type="button" className="btn-hud flex items-center gap-1.5 px-3 py-1.5 text-[11px] tracking-widest disabled:opacity-40" {...props}>
      {Icon && <Icon size={13} aria-hidden />}
      {children}
    </button>
  )
}
