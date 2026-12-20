// A titled block inside a Settings tab. `aside` shows a status on the right of the title.
export default function Section({ icon: Icon, title, aside, children }) {
  return (
    <section className="border-b border-arc/10 px-4 py-4">
      <h3 className="mb-3 flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.22em] text-arc">
        <span className="flex items-center gap-2">
          {Icon && <Icon size={14} aria-hidden />}
          {title}
        </span>
        {aside}
      </h3>
      <div className="space-y-3">{children}</div>
    </section>
  )
}
