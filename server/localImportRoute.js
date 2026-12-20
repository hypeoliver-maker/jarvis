import { CURRENCIES } from '../src/core/config/currencies.js'
import { KIND_IDS } from '../src/core/config/profile.js'
import { listImportFiles, loadSanitized } from './localImport.js'

// The data/ folder import as a pure request handler, shared by the Vite dev server (server/localImportPlugin.js) and the desktop
// app (electron/main.mjs serves it under its own protocol). Same endpoint, same privacy model: the CSV is read and cleaned here and
// only the sanitized result is returned.
//
//   GET /api/local-import        -> the importable files in the folder (names, sizes, dates)
//   GET /api/local-import/file   -> one of them, sanitized. Query: name=<exact file name>, portfolio=<id>, portfolioName, kind,
//                                   currency=<base currency>, mode=snapshot (file values instead of live prices)

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i

/**
 * @param {{ method: string, host?: string, url: string }} req  `url` may be relative ("/file?name=...") or absolute
 * @param {string} dir  the folder the files live in
 * @param {{ allowHost?: (host: string) => boolean }} [opts]  the dev server only answers localhost (blocks DNS rebinding); the app passes its own check
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function handleLocalImport(req, dir, { allowHost = (h) => LOCAL_HOST.test(h) } = {}) {
  if (!allowHost(req.host ?? '')) return { status: 403, body: { ok: false, error: 'Local access only.' } }
  if (req.method !== 'GET') return { status: 405, body: { ok: false, error: 'GET only.' } }

  try {
    const url = new URL(req.url, 'http://localhost')
    const route = url.pathname.replace(/^\/+|\/+$/g, '')
    if (!route) return { status: 200, body: { ok: true, dir: 'data', files: await listImportFiles(dir) } }
    if (route !== 'file') return { status: 404, body: { ok: false, error: 'Unknown route.' } }

    const q = url.searchParams
    const currency = q.get('currency')
    const id = q.get('portfolio') ?? ''
    if (!q.get('name') || !/^[\p{L}\p{N}_-]{1,40}$/u.test(id)) return { status: 400, body: { ok: false, error: 'Missing file name or portfolio.' } }
    const kind = q.get('kind')
    const portfolio = { id, name: (q.get('portfolioName') ?? id).slice(0, 40), kind: KIND_IDS.includes(kind) ? kind : 'other' }
    const opts = { mode: q.get('mode') === 'snapshot' ? 'snapshot' : 'auto', baseCurrency: CURRENCIES.includes(currency) ? currency : 'USD' }
    const result = await loadSanitized(dir, q.get('name'), portfolio, opts)
    return { status: result.ok ? 200 : result.error?.startsWith('File not found') ? 404 : 422, body: result }
  } catch {
    return { status: 500, body: { ok: false, error: 'Import failed unexpectedly.' } } // no stack/paths/contents in the response
  }
}
