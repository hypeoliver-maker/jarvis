// A row of mutually exclusive choices (the view switcher, the breakdown grouping). Arrow keys move between them.
// `controls` is the id of the element the selection drives; each tab gets `${idPrefix}-tab-${id}` so that element can label itself.
export default function Segmented({ label, value, options, onChange, idPrefix, controls, hideLabelsBelowSm = false }) {
  const onKeyDown = (e) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const i = options.findIndex((o) => o.id === value)
    const next = options[(i + step + options.length) % options.length]
    onChange(next.id)
    document.getElementById(`${idPrefix}-tab-${next.id}`)?.focus()
  }

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex border border-arc/20">
      {options.map(({ id, label: text, icon: Icon, title }) => {
        const active = value === id
        return (
          <button
            key={id}
            id={`${idPrefix}-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={controls}
            tabIndex={active ? 0 : -1}
            title={title ?? text}
            onClick={() => onChange(id)}
            className={`flex items-center gap-1.5 px-2 py-0.5 text-[11px] tracking-widest transition-colors ${active ? 'bg-arc/20 text-arc shadow-[0_0_10px_rgb(56_225_255/0.35)]' : 'text-ink-dim hover:text-arc'}`}
          >
            {Icon && <Icon size={12} aria-hidden />}
            <span className={hideLabelsBelowSm ? 'hidden sm:inline' : undefined}>{text}</span>
          </button>
        )
      })}
    </div>
  )
}
