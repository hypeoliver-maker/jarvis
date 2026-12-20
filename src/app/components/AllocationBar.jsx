// Stacked horizontal bar. segments: [{ key, value, color, label }]. Empty total renders a dashed track.
export default function AllocationBar({ segments, height = 'h-2' }) {
  const total = segments.reduce((s, x) => s + x.value, 0)

  if (total <= 0) return <div className={`${height} w-full border border-dashed border-line-hi`} aria-label="No allocation yet" />

  return (
    <div className={`flex ${height} w-full overflow-hidden bg-line`} role="img" aria-label="Allocation">
      {segments
        .filter((s) => s.value > 0)
        .map((s) => (
          <div key={s.key} title={`${s.label} ${((s.value / total) * 100).toFixed(1)}%`} style={{ width: `${(s.value / total) * 100}%`, background: s.color }} />
        ))}
    </div>
  )
}
