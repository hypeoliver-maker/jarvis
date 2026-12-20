import fs from 'node:fs'
import path from 'node:path'

// The desktop app's persistent key/value store: one JSON file in the app's data folder, hydrated into memory at startup (the renderer
// reads it synchronously) and written back - debounced and atomically - after every change. Compared with the browser's localStorage
// it survives a change of the app's address, is easy to back up, and can keep secrets encrypted at rest.
//
// File format: { "v": 1, "data": { "<key>": "<string>" | { "enc": "<base64>" } } }
// Keys matching SECRET_KEY are encrypted with the operating system's credential store (Electron safeStorage: DPAPI on Windows,
// Keychain on macOS, libsecret/kwallet on Linux) whenever it is available; otherwise they are stored as plain text like the browser does.

const SECRET_KEY = /(^|\.)(finnhub\.key|token|secret|password)/i
export const isSecretKey = (k) => SECRET_KEY.test(k)

/**
 * @param {{ file: string, encrypt?: (s: string) => Buffer, decrypt?: (b: Buffer) => string, canEncrypt?: () => boolean, debounceMs?: number }} opts
 */
export function createStore({ file, encrypt, decrypt, canEncrypt = () => false, debounceMs = 250 }) {
  let data = new Map()
  let timer = null
  let dirty = false

  const encode = (k, v) => (isSecretKey(k) && canEncrypt() ? { enc: encrypt(v).toString('base64') } : v)
  const decode = (v) => {
    if (typeof v === 'string') return v
    if (v && typeof v.enc === 'string' && decrypt) return decrypt(Buffer.from(v.enc, 'base64'))
    return null
  }

  function load() {
    data = new Map()
    let raw
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch {
      return this // first run
    }
    try {
      const parsed = JSON.parse(raw)
      for (const [k, v] of Object.entries(parsed?.data ?? {})) {
        try {
          const s = decode(v)
          if (s != null) data.set(k, s)
        } catch {
          /* an undecryptable secret (different OS user / machine) is dropped, not fatal: the user re-enters the key */
        }
      }
    } catch {
      // A corrupt file must never be silently overwritten: keep it beside the new one for recovery.
      try {
        fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
      } catch {
        /* nothing more we can do */
      }
    }
    return this
  }

  function flush() {
    clearTimeout(timer)
    timer = null
    if (!dirty) return
    dirty = false
    const out = { v: 1, data: Object.fromEntries([...data].map(([k, v]) => [k, encode(k, v)])) }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 })
    fs.renameSync(tmp, file) // atomic: a crash mid-write leaves the previous file intact
  }

  const schedule = () => {
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(flush, debounceMs)
    timer.unref?.()
  }

  return {
    load,
    flush,
    get: (k) => (data.has(k) ? data.get(k) : null),
    set(k, v) {
      data.set(String(k), String(v))
      schedule()
    },
    remove(k) {
      if (data.delete(k)) schedule()
    },
    /** Everything except internal keys (prefixed "__"), as a plain object - what the renderer hydrates from. */
    snapshot: () => Object.fromEntries([...data].filter(([k]) => !k.startsWith('__'))),
  }
}
