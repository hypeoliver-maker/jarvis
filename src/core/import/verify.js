import { platform } from '../../platform/index.js'

/**
 * Checks that Yahoo can actually price each ticker, so an import never creates a "live" position that
 * would show "no price". Only a definite "not found" counts as missing: network trouble means
 * "unverified", not "bad ticker".
 * @returns {Promise<{ missing: string[], failed: number, types: Record<string, string> }>}  types = Yahoo's instrument type per ticker (EQUITY, ETF ...)
 */
export async function verifyYahooTickers(tickers, { fetchImpl = (...a) => platform.http.fetch(...a), urlFor = (t) => platform.http.url('yahoo', `/v8/finance/chart/${encodeURIComponent(t)}?range=1d&interval=1d`), timeoutMs = 8000 } = {}) {
  const missing = []
  const types = {}
  let failed = 0
  let i = 0
  const worker = async () => {
    while (i < tickers.length) {
      const t = tickers[i++]
      try {
        // (A browser ignores the User-Agent header; Node needs it for Yahoo to answer.)
        const res = await fetchImpl(urlFor(t), { headers: { 'User-Agent': 'Mozilla/5.0 (JARVIS)' }, signal: AbortSignal.timeout(timeoutMs) })
        if (res.status === 404) missing.push(t)
        else if (!res.ok) failed++
        else {
          const meta = (await res.json())?.chart?.result?.[0]?.meta
          if (!(meta?.regularMarketPrice > 0)) missing.push(t)
          else if (meta.instrumentType) types[t] = meta.instrumentType
        }
      } catch {
        failed++
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, tickers.length) }, worker))
  return { missing, failed, types }
}
