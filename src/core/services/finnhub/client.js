import { platform } from '../../../platform/index.js'
import { FINNHUB } from '../../config/finnhub.js'
import { finnhubKey as defaultKeyStore, KEY_PATTERN } from './keyStore.js'
import { createLimiter } from './limiter.js'
import { toFinnhubSymbol } from './symbols.js'

// Finnhub /quote client. Returns quotes in the same shape as the other providers
// ({ price, prevClose, currency, asOf, provider, live }) so valuation code doesn't care.
//
// Error kinds: nokey | auth (401) | plan (403) | rate (429) | budget (our own cap) | empty (all-zero
// quote = unknown symbol) | network | timeout | server | aborted

class FinnhubError extends Error {
  constructor(kind, message, extra = {}) {
    super(message)
    this.name = 'FinnhubError'
    this.kind = kind
    Object.assign(this, extra)
  }
}

export function createFinnhub({ fetchImpl = (...a) => platform.http.fetch(...a), urlFor = (path) => platform.http.url('finnhub', path), keyStore = defaultKeyStore, limiter, now = Date.now, cfg = FINNHUB } = {}) {
  const lim = limiter ?? createLimiter({ max: cfg.maxPerMinute, windowMs: cfg.windowMs, now })
  const cache = new Map() // finnhub symbol -> { t, quote }
  const unsupported = new Map() // finnhub symbol -> 'plan' | 'empty' (this session, until the key changes)
  let cooldownUntil = 0
  let invalidKey = null // the exact key string Finnhub rejected
  let lastError = null
  let lastOkAt = null
  const listeners = new Set()

  const status = () => (!keyStore.has() ? 'nokey' : invalidKey === keyStore.get() ? 'invalid' : now() < cooldownUntil ? 'cooldown' : 'ok')
  const snapshot = () => ({ status: status(), callsLastMinute: lim.used(), cap: lim.max, cooldownUntil, lastError, lastOkAt, unsupported: [...unsupported.keys()] })
  let snap = snapshot()
  const emit = () => {
    snap = snapshot()
    listeners.forEach((fn) => fn())
  }

  // A different key can have different access: forget everything we learned about the old one.
  keyStore.subscribe(() => {
    unsupported.clear()
    cache.clear()
    cooldownUntil = 0
    lastError = null
    emit()
  })

  async function request(symbol, key, signal) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs)
    const forward = () => ctrl.abort()
    signal?.addEventListener('abort', forward, { once: true })
    try {
      let res
      try {
        // Key goes in the header (never the URL). The Vite proxy forwards it to finnhub.io.
        res = await fetchImpl(urlFor(`/quote?symbol=${encodeURIComponent(symbol)}`), { headers: { 'X-Finnhub-Token': key, Accept: 'application/json' }, signal: ctrl.signal })
      } catch (e) {
        if (signal?.aborted) throw new FinnhubError('aborted', 'Cancelled')
        if (ctrl.signal.aborted) throw new FinnhubError('timeout', 'Finnhub did not answer in time')
        throw new FinnhubError('network', e.message)
      }
      if (res.status === 401) throw new FinnhubError('auth', 'Finnhub rejected the API key', { status: 401 })
      if (res.status === 403) throw new FinnhubError('plan', 'Not covered by your Finnhub plan', { status: 403 })
      if (res.status === 429) {
        const retry = Number(res.headers?.get?.('retry-after'))
        throw new FinnhubError('rate', 'Finnhub rate limit reached', { status: 429, retryAfterMs: retry > 0 ? retry * 1000 : cfg.cooldownMs })
      }
      if (!res.ok) throw new FinnhubError('server', `Finnhub HTTP ${res.status}`, { status: res.status })
      let j
      try {
        j = await res.json()
      } catch {
        throw new FinnhubError('server', 'Finnhub returned invalid JSON')
      }
      // Unknown symbols come back as HTTP 200 with every field 0.
      if (!Number.isFinite(j?.c) || j.c <= 0) throw new FinnhubError('empty', 'No quote for this symbol')
      return {
        price: j.c,
        prevClose: j.pc > 0 ? j.pc : j.c,
        dayHigh: j.h,
        dayLow: j.l,
        currency: 'USD', // free plan = US listings only
        asOf: j.t > 0 ? j.t * 1000 : now(),
        provider: 'finnhub',
        live: true,
      }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', forward)
    }
  }

  async function pool(items, worker, limit) {
    let i = 0
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) await worker(items[i++])
    }))
  }

  return {
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    getState: () => {
      // A cooldown ends by the clock, not by an event: rebuild the snapshot once it has expired
      // (stable object afterwards, so React's external-store check stays happy).
      if (snap.status === 'cooldown' && now() >= cooldownUntil) snap = snapshot()
      return snap
    },

    /**
     * @param requests {key, providerId}[]  (Yahoo-style tickers)
     * @returns {{ quotes: Record<string, Quote>, skipped: string[], errors: string[], calls, cached, status }}
     *   `skipped` = request keys Finnhub did not answer, for the caller to fetch elsewhere.
     */
    async fetchQuotes(requests, { signal } = {}) {
      const out = { quotes: {}, skipped: [], errors: [], calls: 0, cached: 0, status: status() }
      const key = keyStore.get()
      if (out.status !== 'ok') {
        out.skipped = requests.map((r) => r.key)
        return out
      }

      const todo = []
      for (const r of requests) {
        const sym = toFinnhubSymbol(r.providerId)
        if (!sym || unsupported.has(sym)) out.skipped.push(r.key)
        else if (cache.get(sym) && now() - cache.get(sym).t < cfg.cacheTtlMs) {
          out.quotes[r.key] = cache.get(sym).quote
          out.cached++
        } else todo.push({ key: r.key, sym })
      }

      let halted = false
      await pool(
        todo,
        async ({ key: rk, sym }) => {
          if (halted || signal?.aborted) return void out.skipped.push(rk)
          if (!lim.tryAcquire()) {
            out.status = 'budget'
            return void out.skipped.push(rk)
          }
          out.calls++
          try {
            const quote = await request(sym, key, signal)
            cache.set(sym, { t: now(), quote })
            out.quotes[rk] = quote
            lastOkAt = now()
            lastError = null
          } catch (e) {
            out.skipped.push(rk)
            if (e.kind === 'auth') {
              invalidKey = key
              halted = true
              lastError = e.message
            } else if (e.kind === 'rate') {
              cooldownUntil = now() + e.retryAfterMs
              halted = true
              lastError = e.message
            } else if (e.kind === 'plan' || e.kind === 'empty') {
              unsupported.set(sym, e.kind) // Yahoo handles it; don't spend calls asking again
            } else if (e.kind !== 'aborted') {
              lastError = e.message
              out.errors.push(`finnhub ${sym}: ${e.message}`)
            }
          }
        },
        cfg.concurrency,
      )

      out.status = status() === 'ok' ? out.status : status()
      emit()
      return out
    },

    /** Checks a key with one AAPL call, without saving it. Never throws. */
    async testKey(candidate, { signal } = {}) {
      const k = String(candidate ?? '').trim()
      if (!KEY_PATTERN.test(k)) return { ok: false, kind: 'format', message: 'That does not look like a Finnhub key (10-64 letters/digits).' }
      if (!lim.tryAcquire()) return { ok: false, kind: 'budget', message: 'Local call budget used up this minute - try again shortly.' }
      try {
        const q = await request('AAPL', k, signal)
        return { ok: true, kind: 'ok', message: `Key accepted. AAPL ${q.price} USD.` }
      } catch (e) {
        emit()
        switch (e.kind) {
          case 'auth':
            return { ok: false, kind: 'auth', message: 'Rejected: Finnhub says the key is invalid.' }
          case 'plan':
            return { ok: true, kind: 'plan', message: 'Key is valid, but your plan does not cover this endpoint.' }
          case 'rate':
            return { ok: true, kind: 'rate', message: 'Key is valid, but Finnhub is rate-limiting right now.' }
          case 'empty':
            return { ok: true, kind: 'empty', message: 'Key accepted (no quote returned - market or data issue).' }
          case 'aborted':
            return { ok: false, kind: 'aborted', message: 'Cancelled.' }
          default:
            return { ok: false, kind: e.kind, message: `Could not reach Finnhub (${e.message}). Is npm run dev running?` }
        }
      }
    },
  }
}

export const finnhub = createFinnhub()
