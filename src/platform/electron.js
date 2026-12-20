import { checkCollection, checkLine, checkLines, checkPrefix, RecordsError } from './records.js'
import { resolveNewsUrl, resolveUrl } from './routes.js'

// Desktop adapter (Electron). Same shape as browser.js, but every capability goes through the bridge the preload script exposes as
// window.jarvisNative (see electron/preload.cjs and electron/main.mjs):
//
//   storage   a file in the app's data folder (electron/store.mjs), hydrated into memory once, then written through.
//             Survives a change of the app's address, and the Finnhub key is encrypted at rest by the OS.
//   records   append-only line collections, one file each in the app's data folder (electron/records.mjs): the store for logs and memory,
//             which the key/value storage above is the wrong shape for (it is rewritten whole and preloaded into the page).
//   http      market-data requests run in the main process: no CORS, no dev-server proxy. Only the services in routes.js are reachable.
//   files     native open / save dialogs
//   window    frameless window with a custom dark title bar (TitleBar.jsx)

const abortError = () => new DOMException('Aborted', 'AbortError')
const NULL_BODY = new Set([101, 204, 205, 304])

/** @param native the object from the preload script (window.jarvisNative) */
export function createElectronAdapter(native) {
  // ---- storage: in-memory cache over the persisted snapshot
  const cache = new Map(Object.entries(native.storage.snapshot ?? {}))
  const storage = {
    getItem: (k) => (cache.has(k) ? cache.get(k) : null),
    setItem(k, v) {
      cache.set(k, String(v))
      native.storage.set(k, String(v))
    },
    removeItem(k) {
      cache.delete(k)
      native.storage.remove(k)
    },
    keys: () => [...cache.keys()],
  }

  // ---- records: checked here first, then answered by the main process as an envelope ({ ok: true, value } or { ok: false, code, message })
  const bridge = native.records
  async function viaMain(method, ...args) {
    if (!bridge || typeof bridge[method] !== 'function') throw new RecordsError('unavailable', 'this version of the app has no records store')
    let answer
    try {
      answer = await bridge[method](...args)
    } catch {
      throw new RecordsError('io_error', 'the records store did not answer')
    }
    if (answer?.ok === true) return answer.value
    if (answer?.ok === false && typeof answer.code === 'string') throw new RecordsError(answer.code, String(answer.message ?? 'the records store refused the request'))
    throw new RecordsError('io_error', 'the records store answered something unexpected')
  }
  const records = {
    kind: 'file',
    append: async (name, line) => viaMain('append', checkCollection(name), checkLine(line)),
    readAll: async (name) => viaMain('readAll', checkCollection(name)),
    rewrite: async (name, lines) => viaMain('rewrite', checkCollection(name), checkLines(lines)),
    remove: async (name) => viaMain('remove', checkCollection(name)),
    size: async (name) => viaMain('size', checkCollection(name)),
    list: async (prefix = '') => viaMain('list', checkPrefix(prefix)),
  }

  // ---- http: a fetch() look-alike backed by the main process
  async function fetchViaMain(url, init = {}) {
    const signal = init.signal
    if (signal?.aborted) throw abortError()
    const id = native.http.nextId()
    const onAbort = () => native.http.abort(id)
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers) : { ...(init.headers ?? {}) }
      const res = await native.http.request({ id, url: String(url), method: init.method ?? 'GET', headers, body: typeof init.body === 'string' ? init.body : undefined })
      if (signal?.aborted) throw abortError()
      if (res.error) {
        if (res.error === 'aborted') throw abortError()
        throw new TypeError(res.error)
      }
      return new Response(NULL_BODY.has(res.status) ? null : res.body, { status: res.status, statusText: res.statusText, headers: res.headers })
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  // The same call, but the body arrives as a stream: init.stream = true (an extension; a browser's own fetch simply ignores it and streams
  // anyway). Resolves with the Response as soon as the status is known; the body then fills as the main process relays chunks.
  function streamViaMain(url, init) {
    const signal = init.signal
    if (signal?.aborted) return Promise.reject(abortError())
    const id = native.http.nextId()
    const headers = init.headers instanceof Headers ? Object.fromEntries(init.headers) : { ...(init.headers ?? {}) }
    return new Promise((resolve, reject) => {
      let controller
      let settled = false
      let off = () => {}
      const finish = () => {
        off()
        signal?.removeEventListener('abort', onAbort)
      }
      const onAbort = () => native.http.abort(id)
      const body = new ReadableStream({
        start: (c) => void (controller = c),
        cancel: () => (native.http.abort(id), finish()),
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      off = native.http.stream({ id, url: String(url), method: init.method ?? 'GET', headers, body: typeof init.body === 'string' ? init.body : undefined }, (msg) => {
        if (msg.head) {
          settled = true
          resolve(new Response(NULL_BODY.has(msg.head.status) ? null : body, { status: msg.head.status, statusText: msg.head.statusText, headers: msg.head.headers }))
        } else if (msg.chunk) controller.enqueue(msg.chunk)
        else if (msg.done) {
          controller.close()
          finish()
        } else if (msg.error) {
          const err = msg.error === 'aborted' ? abortError() : new TypeError(msg.error)
          if (settled) controller.error(err)
          else reject(err)
          finish()
        }
      })
    })
  }

  const info = native.info ?? {}
  return {
    id: 'electron',
    isDesktop: true,

    async init() {},

    storage,

    records,

    http: {
      mode: 'direct', // real upstream URLs (routes.js): the main process, not a dev server, makes the call
      url: (service, path) => resolveUrl('direct', service, path),
      newsUrl: (id) => resolveNewsUrl('direct', id),
      fetch: (url, init = {}) => (init.stream ? streamViaMain(url, init) : fetchViaMain(url, init)),
    },

    files: {
      async pickFiles({ multiple = true } = {}) {
        const list = await native.files.open({ multiple })
        return list.map((f) => ({ name: f.name, size: f.size, arrayBuffer: async () => f.data.buffer.slice(f.data.byteOffset, f.data.byteOffset + f.data.byteLength) }))
      },
      readFile: (file) => file.arrayBuffer(),
      async saveFile(name, text) {
        await native.files.save(name, text)
      },
    },

    // The data folder import is served by the app itself under the same URL the dev server uses.
    localApi: (path = '') => `/api/local-import${path}`,
    openDataFolder: () => native.openDataFolder(),

    // Local speech-to-text models. Files themselves are fetched same-origin (no IPC, see platform/browser.js); only the initial
    // download from huggingface.co needs the privileged main process. `download`'s onProgress fires only for this model's own
    // progress events, and is unsubscribed once the download settles.
    stt: {
      listModels: () => native.stt.models(),
      async download(modelId, onProgress) {
        const off = onProgress ? native.stt.onProgress((p) => p.modelId === modelId && onProgress(p)) : null
        try {
          return await native.stt.download(modelId)
        } finally {
          off?.()
        }
      },
    },
    storageLabel: 'this computer',

    openExternal: (url) => native.openExternal(url),

    /** Window chrome. `null` in the browser; here the app draws its own title bar (TitleBar.jsx). */
    window: { os: info.os ?? 'win32', titleBarHeight: info.titleBarHeight ?? 36 },
    app: { name: info.name ?? 'JARVIS', version: info.version ?? '', dataFolder: info.dataFolder ?? null, packaged: !!info.packaged },
  }
}
