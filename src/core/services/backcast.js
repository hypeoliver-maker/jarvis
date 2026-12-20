import { platform } from '../../platform/index.js'
import { DRIVERS, buildBackcast, mergeResolutions, parseChartSeries } from '../lib/backcast.js'

// Fetches the real market series behind the estimated history (see core/lib/backcast.js).
// Per driver: daily for a year, hourly for a month, 5-minute for 5 days - three keyless Yahoo chart calls.

const RESOLUTIONS = [['1y', '1d'], ['1mo', '60m'], ['5d', '5m']] // coarse -> fine (finer wins when merged)

const defaultUrl = (symbol, range, interval) => platform.http.url('yahoo', `/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`)

async function fetchSeries(symbol, { fetchImpl, urlFor }) {
  const parts = await Promise.all(
    RESOLUTIONS.map(async ([range, interval]) => {
      try {
        const res = await fetchImpl(urlFor(symbol, range, interval))
        return res.ok ? parseChartSeries(await res.json()) : []
      } catch {
        return []
      }
    }),
  )
  return mergeResolutions(parts)
}

/**
 * @param weights {stock, etf, crypto, cash} fractions summing to 1
 * @returns {Promise<{ ok: true, method: 'market-model', generatedAt, weights, points, drivers, missing } | { ok: false }>}
 */
export async function fetchBackcast({ weights, now = Date.now(), fetchImpl = (...a) => platform.http.fetch(...a), urlFor = defaultUrl } = {}) {
  const classes = ['stock', 'etf', 'crypto'].filter((c) => weights[c] > 0)
  const entries = await Promise.all(classes.map(async (c) => [c, await fetchSeries(DRIVERS[c].symbol, { fetchImpl, urlFor })]))
  const series = Object.fromEntries(entries.filter(([, s]) => s.length))
  const built = buildBackcast({ weights, series })
  return built ? { ok: true, method: 'market-model', generatedAt: now, weights, ...built } : { ok: false }
}
