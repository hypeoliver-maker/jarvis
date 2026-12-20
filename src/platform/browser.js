import { STT_MODELS_BASE } from '../core/config/stt.js'
import { createStorageRecords } from './records.js'
import { resolveNewsUrl, resolveUrl } from './routes.js'

// Browser adapter (also used under vitest / Node). Every browser-only capability the app needs
// sits behind this object; a desktop shell provides the same shape (see README.md).

const memory = new Map()
const memoryStorage = {
  getItem: (k) => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => void memory.set(k, String(v)),
  removeItem: (k) => void memory.delete(k),
  keys: () => [...memory.keys()],
}

function pickBackend() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.getItem('__jarvis_probe__')
      return {
        getItem: (k) => localStorage.getItem(k),
        setItem: (k, v) => localStorage.setItem(k, v),
        removeItem: (k) => localStorage.removeItem(k),
        keys: () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)),
      }
    }
  } catch {
    /* blocked (private mode): fall through to memory */
  }
  return memoryStorage
}

const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined'
const httpMode = hasDom ? 'proxy' : 'direct' // Node (tests, CLI) has no dev server to proxy through
const storage = pickBackend()

export const browser = {
  id: 'browser',
  isDesktop: false,

  /** Awaited once before the UI renders. Desktop adapters hydrate their storage cache here. */
  async init() {},

  /** Synchronous key/value store. Values are strings. */
  storage,

  /** Append-only line collections (src/platform/records.js). In a browser they live in the storage above and are small: the desktop
   * app keeps them as files instead. */
  records: createStorageRecords(storage),

  http: {
    mode: httpMode,
    url: (service, path) => resolveUrl(httpMode, service, path),
    newsUrl: (id) => resolveNewsUrl(httpMode, id),
    fetch: (...args) => fetch(...args),
  },

  files: {
    /** Opens the OS file picker. Resolves [] if cancelled. Returns File-like objects (name, size, arrayBuffer()). */
    pickFiles({ accept = '', multiple = true } = {}) {
      return new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = accept
        input.multiple = multiple
        input.onchange = () => resolve([...input.files])
        input.oncancel = () => resolve([])
        input.click()
      })
    },
    readFile: (file) => file.arrayBuffer(),
    /** Offers `text` as a download / save dialog. */
    saveFile(name, text, mime = 'application/json') {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([text], { type: mime }))
      a.download = name
      a.click()
      URL.revokeObjectURL(a.href)
    },
  },

  /**
   * URL builder for the dev server's data/ folder import (an advanced, dev-only feature). null where it does not
   * exist - a desktop adapter would offer a native folder picker instead, and the import wizard works everywhere.
   */
  localApi: hasDom ? (path = '') => `/api/local-import${path}` : null,

  /** Local speech-to-text models (server/sttModelRoute.js). `listModels` works in a plain browser tab too (the dev server serves the
   * same route); `download` does not - there is no privileged process here to fetch huggingface.co, so it is null and Settings tells
   * the user to run `npm run stt:model` instead. See platform/electron.js for the desktop version. */
  stt: {
    async listModels() {
      try {
        const r = await fetch(STT_MODELS_BASE)
        return r.ok ? (await r.json()).models : []
      } catch {
        return []
      }
    },
    download: null,
  },

  /** Desktop-only members, present (as null) so both adapters have the same shape. */
  openDataFolder: null,
  /** Where the app keeps its data, in words (for help text). */
  storageLabel: 'this browser',
  window: null, // window chrome (custom title bar) - see electron.js
  app: null, // { name, version, dataFolder, packaged }

  /** Opens a link in the user's default browser (never inside the app window). */
  openExternal(url) {
    if (hasDom) window.open(url, '_blank', 'noopener,noreferrer')
  },
}
