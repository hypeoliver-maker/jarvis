import { useMemo } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { niceScale, timeTicks } from '../../../core/lib/chartScale.js'
import { formatDate, formatDateTime, formatMoney, formatPct, formatSigned, trendClass } from '../../../core/lib/format.js'

const ARC = '#38e1ff'
const ARC_DIM = '#1c7e93'
const EST = '#8b7cff'
const INK_DIM = '#6d869a'
const LINE = '#16283a'

// en-GB for compact numbers ("120K") and clock ticks ("19:30"): other locales print things like "120 t" and "19.30". Dates follow your format.
const compact = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 2 })
const tickLabel = (range) => (t) =>
  range === '1D'
    ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : formatDate(t, range === '1Y' || range === 'ALL' ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })

function Tooltip_({ active, payload, baseline }) {
  if (!active || !payload?.length) return null
  const row = payload[0].payload
  const estimated = row.real == null
  const v = row.real ?? row.est
  const delta = baseline > 0 ? v / baseline - 1 : null
  return (
    <div className="min-w-[9.5rem] border border-arc/30 bg-void/90 px-2.5 py-1.5 text-xs shadow-[0_0_18px_rgb(56_225_255/0.15)] backdrop-blur">
      <p className="text-[10px] tracking-wide text-ink-dim">{formatDateTime(row.t, { dateStyle: 'medium', timeStyle: 'short' })}</p>
      <p className={`mt-0.5 text-sm tabular-nums ${estimated ? 'text-[#a99bff]' : 'text-ink'}`}>{formatMoney(v)}</p>
      {delta != null && (
        <p className={`tabular-nums ${trendClass(delta)}`}>
          {formatSigned(v - baseline)} <span className="text-ink-dim">({formatPct(delta)})</span>
        </p>
      )}
      {estimated && <p className="mt-0.5 text-[9px] tracking-[0.2em] text-[#a99bff]">ESTIMATED</p>}
    </div>
  )
}

// The "live" end of the line: a solid dot with a slow pulse (CSS, so it stops with the Animations setting).
function LiveDot({ cx, cy, color }) {
  if (cx == null || cy == null) return null
  return (
    <g>
      <circle cx={cx} cy={cy} r="5" fill={color} className="chart-pulse" />
      <circle cx={cx} cy={cy} r="3.2" fill={color} stroke="#02050a" strokeWidth="1.2" />
    </g>
  )
}

/**
 * Net-worth area chart. `rows` = [{ t, real, est }] (real = recorded, est = back-calculated), `domain` = [t0, t1] for the X axis
 * (wider than the data while history is still building; the empty part is hatched), `baseline` = the value at the start of the range.
 */
export default function PortfolioChart({ rows, domain, range, baseline, trend }) {
  const values = useMemo(() => rows.map((r) => r.real ?? r.est).filter(Number.isFinite), [rows])
  const y = useMemo(() => niceScale(Math.min(...values), Math.max(...values), 4), [values])
  const xTicks = useMemo(() => timeTicks(domain[0], domain[1], 5), [domain])
  const last = rows[rows.length - 1]
  const first = rows[0]
  const gap = first.t - domain[0] > (domain[1] - domain[0]) * 0.12 // a visible stretch before the first reading
  const dotColor = trend >= 0 ? '#3dffa2' : '#ff4d6a'

  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 10, right: 4, bottom: 0, left: 8 }}>
        <defs>
          <linearGradient id="nw-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={ARC} stopOpacity="0.34" />
            <stop offset="55%" stopColor={ARC} stopOpacity="0.08" />
            <stop offset="100%" stopColor={ARC} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="nw-stroke" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={ARC_DIM} />
            <stop offset="100%" stopColor={ARC} />
          </linearGradient>
          <linearGradient id="nw-est-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={EST} stopOpacity="0.2" />
            <stop offset="100%" stopColor={EST} stopOpacity="0" />
          </linearGradient>
          <pattern id="nw-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke={ARC} strokeOpacity="0.09" strokeWidth="1" />
          </pattern>
        </defs>

        <CartesianGrid vertical={false} stroke={ARC} strokeOpacity={0.07} strokeDasharray="2 6" />
        <XAxis
          dataKey="t"
          type="number"
          scale="time"
          domain={domain}
          ticks={xTicks}
          tickFormatter={tickLabel(range)}
          stroke={INK_DIM}
          tick={{ fontSize: 10, fill: INK_DIM }}
          tickLine={false}
          axisLine={{ stroke: LINE }}
          tickMargin={6}
          padding={{ left: 0, right: 0 }}
        />
        <YAxis
          orientation="right"
          domain={y?.domain ?? ['auto', 'auto']}
          ticks={y?.ticks}
          tickFormatter={(v) => compact.format(v)}
          stroke={INK_DIM}
          tick={{ fontSize: 10, fill: INK_DIM }}
          tickLine={false}
          axisLine={false}
          width={44}
          tickMargin={4}
        />

        {gap && <ReferenceArea x1={domain[0]} x2={first.t} fill="url(#nw-hatch)" ifOverflow="visible" label={{ value: 'BUILDING HISTORY', position: 'insideLeft', fill: INK_DIM, fontSize: 9, letterSpacing: 2, dx: 10 }} />}
        {baseline > 0 && <ReferenceLine y={baseline} stroke={INK_DIM} strokeOpacity={0.55} strokeDasharray="1 4" ifOverflow="hidden" />}

        <Tooltip content={<Tooltip_ baseline={baseline} />} cursor={{ stroke: ARC, strokeOpacity: 0.45, strokeDasharray: '3 3' }} isAnimationActive={false} />
        <Area type="monotone" dataKey="est" stroke={EST} strokeWidth={1.5} strokeDasharray="5 4" fill="url(#nw-est-fill)" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />
        <Area
          type="monotone"
          dataKey="real"
          stroke="url(#nw-stroke)"
          strokeWidth={2}
          fill="url(#nw-fill)"
          dot={false}
          activeDot={{ r: 4, fill: ARC, stroke: '#02050a', strokeWidth: 1.5 }}
          connectNulls={false}
          isAnimationActive={false}
          style={{ filter: 'drop-shadow(0 0 5px rgb(56 225 255 / 0.55))' }}
        />
        {last && Number.isFinite(last.real ?? last.est) && <ReferenceDot x={last.t} y={last.real ?? last.est} ifOverflow="visible" shape={<LiveDot color={dotColor} />} />}
      </AreaChart>
    </ResponsiveContainer>
  )
}
