// Glass panel shell shared by every zone. `zone` is shown as a tiny index tag (matches the wireframe numbers).
// `live` = the panel contains continuous animation (canvas, marquee): it skips the backdrop blur, which the browser would
// otherwise recompute on every animated frame.
export default function Panel({ title, icon: Icon, zone, actions, bare = false, live = false, className = '', children }) {
  return (
    <section className={`panel flex min-h-0 flex-col ${live ? 'panel-live' : ''} ${className}`} data-zone={zone}>
      {!bare && (
        <header className="flex items-center justify-between gap-2 border-b border-arc/10 px-3 py-2">
          <h2 className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-arc">
            {Icon && <Icon size={14} className="opacity-80" aria-hidden />}
            {title}
          </h2>
          <div className="flex items-center gap-2">
            {actions}
            {zone && <span className="text-[10px] text-ink-dim/60">Z{zone}</span>}
          </div>
        </header>
      )}
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  )
}

export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center text-xs text-ink-dim">
      {Icon && <Icon size={22} className="text-arc/50" aria-hidden />}
      {title && <p className="text-ink">{title}</p>}
      {children && <p className="max-w-xs">{children}</p>}
    </div>
  )
}
