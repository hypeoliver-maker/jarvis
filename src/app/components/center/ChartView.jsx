import { useMemo } from 'react'
import { FlaskConical } from 'lucide-react'
import { mergeHistory } from '../../../core/lib/backcast.js'
import { effectiveHistory, nextRecordIn, pointsInRange, RANGES } from '../../../core/lib/history.js'
import { formatMoney, formatPct, formatSigned, trendClass } from '../../../core/lib/format.js'
import { formatDuration } from '../../../core/lib/markets.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useView } from '../../context/ViewContext.jsx'
import { useClock } from '../../hooks/useClock.js'
import BuildingChart from '../chart/BuildingChart.jsx'
import PortfolioChart from '../chart/PortfolioChart.jsx'

const MIN_READINGS = 3 // fewer than this is a dot or a straight stub, not a chart: show the calm placeholder until the line is worth drawing
const FULL_SPAN_FROM = 0.25 // show the whole range (with the unrecorded part hatched) once the data covers a quarter of it...
const FILLED = 0.92 // ...and treat it as complete at 92 %. Below a quarter the chart zooms to what exists, so the line stays readable.

// "1 reading recorded · next in 3 min", ticking on its own so the chart underneath does not re-render every second.
function NextReading({ points }) {
  const now = useClock().getTime()
  const wait = nextRecordIn(points[points.length - 1], now)
  return (
    <>
      {points.length} reading{points.length === 1 ? '' : 's'} recorded · {points.length ? (wait > 0 ? `next in ${formatDuration(Math.ceil(wait / 60_000))}` : 'recording now') : 'first reading on its way'}. The chart appears at {MIN_READINGS}.
    </>
  )
}

// The chart view of the central panel: net worth over time (recorded + estimated). The range lives in the shared view state,
// so it survives a reload and the terminal ("chart 1w") can set it.
export default function ChartView() {
  const { history, backcast, valuation } = usePortfolioContext()
  const { settings } = useSettings()
  const { view, actions } = useView()
  const range = view.chartRange
  const setRange = actions.setChartRange

  // Recorded history since the last portfolio reset (an import / big edit), plus the estimated past before it, scaled to meet it exactly.
  const recorded = useMemo(() => effectiveHistory(history.points), [history.points])
  const hiddenEarlier = history.points.length - recorded.length
  const all = useMemo(() => mergeHistory(recorded, settings.estimatedHistory ? backcast.data : null, valuation.netWorth), [recorded, backcast.data, settings.estimatedHistory, valuation.netWorth])

  const { rows, enough, domain, lastSession, dataSpan } = useMemo(() => {
    const now = Date.now()
    let end = now
    let picked = pointsInRange(all, range, now)
    let session = false
    // On a weekend the last 24 h can hold no market data: fall back to the latest 24 h that has some.
    if (picked.length < 2 && all.length >= 2) {
      end = all[all.length - 1].t
      picked = pointsInRange(all, range, end)
      session = picked.length >= 2 && range === '1D'
    }
    const out = picked.map((p, i, arr) => ({ t: p.t, real: p.est ? null : p.v, est: p.est || (arr[i - 1]?.est && !p.est) ? p.v : null }))
    // An estimate alone is a real (dashed) line already; recorded readings need a few to make one.
    const enough = out.length >= MIN_READINGS || (out.length >= 2 && out.some((r) => r.real == null))
    if (!enough) return { rows: out, enough, domain: null, lastSession: session, dataSpan: 0 }
    const t1 = out[out.length - 1].t
    const span = RANGES[range]
    const covered = t1 - out[0].t
    const full = Number.isFinite(span) && covered >= span * FULL_SPAN_FROM && covered < span * FILLED
    return { rows: out, enough, domain: full ? [t1 - span, t1] : [out[0].t, t1], lastSession: session, dataSpan: covered }
  }, [all, range])

  const v0 = enough ? rows[0].real ?? rows[0].est : 0
  const v1 = enough ? rows[rows.length - 1].real ?? rows[rows.length - 1].est : 0
  const delta = enough ? v1 - v0 : 0
  const deltaPct = enough && v0 > 0 ? delta / v0 : null
  const showsEstimate = rows.some((r) => r.real == null)
  const simulated = backcast.data?.method === 'simulated'
  const span = RANGES[range]
  const filling = enough && Number.isFinite(span) && !showsEstimate && dataSpan < span * FILLED // the range is not yet fully recorded

  const rangeButtons = (
    <div className="flex" role="tablist" aria-label="Time range">
      {Object.keys(RANGES).map((r) => (
        <button
          key={r}
          type="button"
          role="tab"
          aria-selected={range === r}
          onClick={() => setRange(r)}
          className={`px-2 py-0.5 text-[11px] tracking-widest transition-colors ${range === r ? 'bg-arc/20 text-arc shadow-[0_0_10px_rgb(56_225_255/0.35)]' : 'text-ink-dim hover:text-arc'}`}
        >
          {r}
        </button>
      ))}
    </div>
  )

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-2 px-4 pt-3">
        <div>
          <p className="glow-text text-2xl tabular-nums text-arc">{formatMoney(valuation.netWorth)}</p>
          <p className="text-[11px] text-ink-dim">
            total across all accounts
            {lastSession && ' · showing the last trading session'}
            {hiddenEarlier > 0 && <span title="Earlier records described a different portfolio (before your last import or big edit) and are not shown. They are not deleted."> · {hiddenEarlier} earlier record{hiddenEarlier === 1 ? '' : 's'} hidden</span>}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {rangeButtons}
          {enough && (
            <p className={`text-xs tabular-nums ${trendClass(delta)}`} title="Includes any balances you edited or imported during the period, not just market moves.">
              {formatSigned(delta)} {deltaPct != null && `(${formatPct(deltaPct)})`} <span className="text-ink-dim">in {range}{showsEstimate && ' · incl. estimate'}</span>
            </p>
          )}
          {filling && (
            <span className="border border-arc/25 px-1.5 py-0.5 text-[10px] tracking-widest text-ink-dim" title="History is recorded while JARVIS is open, every 5 minutes. The hatched part of the chart has no readings yet.">
              RECORDING · {formatDuration(Math.max(1, Math.round(dataSpan / 60_000)))} OF {range}
            </span>
          )}
          {showsEstimate && (
            <span
              className="flex items-center gap-1.5 border border-[#8b7cff]/40 px-1.5 py-0.5 text-[10px] tracking-widest text-[#a99bff]"
              title={
                simulated
                  ? 'No market data was reachable, so the past was SIMULATED with a seeded random walk. It is not real history. Press REBUILD in Settings to try again.'
                  : `Back-calculated: today's allocation moved with ${backcast.data?.drivers?.join(', ') || 'market'} (real data). Assumes no deposits, trades or currency effects. Recorded history takes over from the dashed line.`
              }
            >
              <FlaskConical size={11} aria-hidden /> {simulated ? 'SIMULATED' : 'ESTIMATED'} · dashed
            </span>
          )}
        </div>
      </div>

      {enough ? (
        <div className="min-h-0 flex-1 px-1 pb-1 pt-3">
          <PortfolioChart rows={rows} domain={domain} range={range} baseline={v0} trend={delta} />
        </div>
      ) : backcast.generating ? (
        <BuildingChart working title="ESTIMATING HISTORY" sub="Fetching real market moves (Nasdaq-100, MSCI World, Bitcoin) to back-calculate your past value." />
      ) : valuation.netWorth === 0 && history.points.length === 0 ? (
        <BuildingChart title="NOTHING TO CHART YET" sub="Add balances or positions to an account, or import a broker file. JARVIS then records your total value every 5 minutes while it is open." />
      ) : (
        <BuildingChart title={`BUILDING ${range} HISTORY`} sub={<NextReading points={recorded} />} />
      )}
    </>
  )
}
