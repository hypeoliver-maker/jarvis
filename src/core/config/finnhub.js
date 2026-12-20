// Finnhub free plan: 60 calls/minute, US stocks/ETFs only, one symbol per /quote call (no batching).
// JARVIS stays well under the limit: a client-side sliding window, a short cache, polling that
// pauses while the tab is hidden, and fallback to Yahoo for anything Finnhub can't or won't serve.
export const FINNHUB = {
  maxPerMinute: 50, // hard client-side cap (plan limit is 60; the rest is headroom for /test + retries)
  windowMs: 60_000,
  cacheTtlMs: 15_000, // repeated refreshes inside this window cost 0 calls
  timeoutMs: 10_000,
  cooldownMs: 60_000, // pause after an HTTP 429 when no Retry-After header is sent
  concurrency: 5,
  keyStorage: 'jarvis.finnhub.key.v1',
}
