import { platform } from '../../../platform/index.js'
import { FINNHUB } from '../../config/finnhub.js'

// The API key lives in the platform's key/value store (browser: plain text in local storage, so anyone with
// access to this browser profile can read it; desktop: encrypted with the OS credential store). It is kept out of settings and backup exports.

export const KEY_PATTERN = /^[A-Za-z0-9_-]{10,64}$/

export const maskKey = (k) => (k ? `${'•'.repeat(Math.max(4, k.length - 4))}${k.slice(-4)}` : '')

export function createKeyStore({ storage = platform.storage, name = FINNHUB.keyStorage } = {}) {
  const listeners = new Set()
  const read = () => {
    try {
      return storage.getItem(name) ?? ''
    } catch {
      return ''
    }
  }
  let key = read()
  const emit = () => listeners.forEach((fn) => fn())

  return {
    get: () => key,
    has: () => key !== '',
    /** Throws Error(message) when the key does not look like a Finnhub key. */
    set(value) {
      const k = String(value ?? '').trim()
      if (!KEY_PATTERN.test(k)) throw new Error('That does not look like a Finnhub key (10-64 letters/digits).')
      key = k
      try {
        storage.setItem(name, k)
      } catch {
        /* stays in memory for this session */
      }
      emit()
    },
    clear() {
      key = ''
      try {
        storage.removeItem(name)
      } catch {
        /* ignore */
      }
      emit()
    },
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  }
}

export const finnhubKey = createKeyStore()
