import { NEWS_SOURCES } from '../core/config/newsSources.js'

// Single source of truth for every external service JARVIS talks to.
//
//   browser (dev/preview)    -> requests go to the local dev server at `proxy`, which forwards them
//                               (the upstreams send no CORS headers for our requests).
//   desktop (Tauri/Electron) -> requests go straight to `upstream` + `prefix` through the native HTTP
//                               layer: no proxy, no CORS. Native code must add the `headers` below.
//
// The Vite dev proxy is generated from this table (buildDevProxy), so the two can never drift apart.

const UA = { 'User-Agent': 'Mozilla/5.0 (JARVIS)', Accept: '*/*' }

const ROUTES = {
  yahoo: { proxy: '/api/yahoo', upstream: 'https://query1.finance.yahoo.com', prefix: '', headers: UA },
  nasdaq: { proxy: '/api/nasdaq', upstream: 'https://api.nasdaq.com', prefix: '', headers: { ...UA, Accept: 'application/json' } },
  // A browser may not send X-Finnhub-Token cross-origin, so it goes through the proxy; the token header passes through untouched.
  finnhub: { proxy: '/api/finnhub', upstream: 'https://finnhub.io', prefix: '/api/v1', headers: null },
  // CORS-enabled upstreams: called directly in every runtime.
  coingecko: { proxy: null, upstream: 'https://api.coingecko.com', prefix: '/api/v3', headers: null },
  frankfurter: { proxy: null, upstream: 'https://api.frankfurter.dev', prefix: '/v1', headers: null },
  // The user's own Ollama (whichever local model config/ai.js prefers) on this machine: plain http on loopback, and only these two calls (POST chat, GET tags).
  // `local` routes may be POSTed to and get a long timeout (a model can need a minute to load and answer).
  ollama: { proxy: '/api/ollama', upstream: 'http://127.0.0.1:11434', prefix: '/api', headers: null, local: true, paths: ['/api/chat', '/api/tags'] },
}

/** @param mode 'proxy' (browser via the dev server) | 'direct' (desktop / Node) */
export function resolveUrl(mode, service, path = '') {
  const r = ROUTES[service]
  if (!r) throw new Error(`Unknown service "${service}"`)
  return mode === 'proxy' && r.proxy ? r.proxy + path : r.upstream + r.prefix + path
}

export function resolveNewsUrl(mode, id) {
  const s = NEWS_SOURCES.find((n) => n.id === id)
  if (!s) throw new Error(`Unknown news source "${id}"`)
  return mode === 'proxy' ? `/api/news/${id}` : s.host + s.path
}

/** Vite `server.proxy` / `preview.proxy` config derived from the table above. */
export function buildDevProxy() {
  const proxy = {}
  for (const r of Object.values(ROUTES)) {
    if (!r.proxy) continue
    proxy[r.proxy] = {
      target: r.upstream,
      changeOrigin: true,
      rewrite: (path) => path.replace(new RegExp('^' + r.proxy), r.prefix),
      ...(r.headers ? { headers: r.headers } : {}),
    }
  }
  for (const s of NEWS_SOURCES) proxy[`/api/news/${s.id}`] = { target: s.host, changeOrigin: true, rewrite: () => s.path, headers: UA }
  return proxy
}

/**
 * Which upstream (if any) a URL belongs to, for a desktop shell that calls services directly: the request must be https (or the local Ollama), on a
 * known service/feed host and under its path prefix. `headers` = what native code must add for that upstream.
 * @returns {{ headers: Record<string,string>, local?: boolean } | null}
 */
export function matchUpstream(rawUrl) {
  let u
  try {
    u = new URL(rawUrl)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null // http only ever matches a route whose upstream is http (Ollama on loopback)
  for (const r of Object.values(ROUTES)) {
    if (new URL(r.upstream).origin !== u.origin || !u.pathname.startsWith(r.prefix)) continue
    if (r.paths && !r.paths.includes(u.pathname)) return null
    return { headers: r.headers ?? {}, local: !!r.local }
  }
  for (const s of NEWS_SOURCES) {
    if (s.host === u.origin && u.pathname === s.path) return { headers: UA }
  }
  return null
}
