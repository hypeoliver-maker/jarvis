// Resilient fetching for the market-data services: a per-request timeout, ONE retry for failures that are usually
// transient (network error, timeout, HTTP 429 / 5xx), and a small concurrency pool. Runtime-neutral: the caller
// injects `fetchImpl` (platform.http.fetch in the app, a stub in tests).

const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504])

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => (clearTimeout(t), reject(new DOMException('Aborted', 'AbortError'))), { once: true })
  })

/**
 * One attempt with a timeout. Resolves to the Response (any status). Rejects with an AbortError only when the CALLER
 * aborted; a timeout rejects with an Error whose message says so.
 */
async function attempt(fetchImpl, url, { signal, timeoutMs, init }) {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => ((timedOut = true), ctrl.abort()), timeoutMs)
  const forward = () => ctrl.abort()
  signal?.addEventListener('abort', forward, { once: true })
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new Error(timedOut ? `timed out after ${timeoutMs / 1000}s` : (e.message || 'network error'))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forward)
  }
}

/**
 * fetch with timeout + one retry on transient failures. Never retries a definite answer (404, 401, 200...).
 * @returns {Promise<Response>} the final response (may still be !ok - the caller decides what that means)
 */
export async function fetchResilient(fetchImpl, url, { signal, timeoutMs = 10_000, retries = 1, backoffMs = 400, init } = {}) {
  let lastError
  for (let n = 0; n <= retries; n++) {
    if (n > 0) await sleep(backoffMs * n + Math.random() * 150, signal)
    try {
      const res = await attempt(fetchImpl, url, { signal, timeoutMs, init })
      if (!TRANSIENT_STATUS.has(res.status) || n === retries) return res
      lastError = new Error(`HTTP ${res.status}`)
    } catch (e) {
      if (signal?.aborted || e.name === 'AbortError') throw e
      lastError = e
    }
  }
  throw lastError
}

/** Runs `worker(item)` for every item with at most `limit` in flight. Results keep the input order; a throwing worker yields the Error. */
export async function pool(items, worker, limit = 6) {
  const results = new Array(items.length)
  let i = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++
        results[idx] = await worker(items[idx], idx).catch((e) => e)
      }
    }),
  )
  return results
}
