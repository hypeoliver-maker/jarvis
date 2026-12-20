import { matchUpstream } from '../src/platform/routes.js'

// What the desktop app's main process is willing to fetch on the renderer's behalf. The renderer is the untrusted side of the
// bridge: it can only ask for GET requests to the services JARVIS actually uses (src/platform/routes.js), over https, with a
// short list of headers. Anything else - another host, http, POST, a file:// URL - is refused before any network call is made.

export const MAX_RESPONSE_BYTES = 15 * 1024 * 1024
export const REQUEST_TIMEOUT_MS = 20_000
export const LOCAL_TIMEOUT_MS = 180_000 // a local model may need a while to load and answer
const MAX_BODY_CHARS = 200_000

// Headers the renderer may set. The upstream's own required headers (User-Agent...) are added by us and win.
const ALLOWED_REQUEST_HEADERS = new Set(['accept', 'x-finnhub-token', 'content-type'])

/**
 * @param {{ url: string, method?: string, headers?: Record<string,string> }} req
 * @returns {{ ok: true, url: string, method: string, body?: string, headers: Record<string,string>, timeoutMs: number } | { ok: false, error: string }}
 */
export function checkRequest(req) {
  const method = (req?.method ?? 'GET').toUpperCase()
  const upstream = matchUpstream(String(req?.url ?? ''))
  if (!upstream) return { ok: false, error: 'That address is not one of the services JARVIS uses.' }
  // GET everywhere; POST only to the local Ollama, with a bounded string body.
  if (method !== 'GET' && !(method === 'POST' && upstream.local)) return { ok: false, error: 'Only GET requests are allowed.' }
  if (method === 'POST' && (typeof req.body !== 'string' || req.body.length > MAX_BODY_CHARS)) return { ok: false, error: 'Invalid request body.' }

  const headers = {}
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    if (ALLOWED_REQUEST_HEADERS.has(k.toLowerCase()) && typeof v === 'string' && v.length < 300 && !/[\r\n]/.test(v)) headers[k] = v
  }
  return { ok: true, url: new URL(req.url).href, method, ...(method === 'POST' ? { body: req.body } : {}), headers: { ...headers, ...upstream.headers }, timeoutMs: upstream.local ? LOCAL_TIMEOUT_MS : REQUEST_TIMEOUT_MS }
}
