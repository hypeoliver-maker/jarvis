// A tiny inline line chart for a series of numbers (e.g. 5 days of hourly closes). Decorative: the numbers next to it carry the meaning.
export default function Sparkline({ series, up, width = 56, height = 16 }) {
  if (!series || series.length < 2) return <span style={{ width, height }} className="inline-block" aria-hidden />
  const lo = Math.min(...series)
  const span = Math.max(...series) - lo || 1
  const x = (i) => (i / (series.length - 1)) * (width - 2) + 1
  const y = (v) => height - 1.5 - ((v - lo) / span) * (height - 3)
  const d = series.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const color = up ? 'var(--color-gain)' : 'var(--color-loss)'
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0 overflow-visible" aria-hidden>
      <path d={`${d}L${x(series.length - 1)} ${height}L${x(0)} ${height}Z`} fill={color} fillOpacity="0.1" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}
