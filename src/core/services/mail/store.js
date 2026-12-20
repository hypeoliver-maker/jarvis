import { gmailProvider, sampleMessage } from './providers.js'

// The mail state machine: connection status, the unread count/list, and the queue of pop-up notifications.
// A tiny external store (subscribe / getSnapshot) so React reads it with useSyncExternalStore and tests need no DOM.
// External content (sender, subject, snippet) is only ever treated as plain text and length-limited here.

const MAX_TOASTS = 3
const MAX_MESSAGES = 20
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

const clean = (m) => ({ id: String(m.id), from: clip(m.from, 80) || 'Unknown sender', subject: clip(m.subject, 140) || '(no subject)', snippet: clip(m.snippet, 200), t: Number.isFinite(m.t) ? m.t : 0, url: /^https?:\/\//.test(m.url ?? '') ? m.url : null })

/**
 * @param {{ provider?: import('./providers.js').MailProvider, now?: () => number }} [opts]
 * State: { providerId, providerLabel, available, status: 'disconnected'|'connecting'|'connected'|'error', error, unread, messages, toasts }
 */
export function createMailStore({ provider = gmailProvider, now = Date.now } = {}) {
  const known = new Set() // message ids already seen; the first sync only fills this (no pop-up flood on connect)
  let baselined = false
  let toastSeq = 0
  const listeners = new Set()
  let state = { providerId: provider.id, providerLabel: provider.label, available: provider.available, status: 'disconnected', error: null, unread: 0, messages: [], toasts: [] }

  const set = (patch) => {
    state = { ...state, ...patch }
    listeners.forEach((fn) => fn())
  }
  const addToasts = (messages, sample = false) => {
    const fresh = messages.map((message) => ({ id: `toast-${++toastSeq}`, message, sample }))
    set({ toasts: [...fresh, ...state.toasts].slice(0, MAX_TOASTS) })
  }

  return {
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    getSnapshot: () => state,

    async connect() {
      if (!provider.available) return set({ status: 'error', error: provider.unavailableReason ?? 'Not available.' })
      set({ status: 'connecting', error: null })
      const r = await provider.connect().catch((e) => ({ ok: false, error: e.message }))
      if (!r.ok) return set({ status: 'error', error: r.error ?? 'Could not connect.' })
      known.clear()
      baselined = false
      set({ status: 'connected', error: null })
      return this.sync()
    },

    async disconnect() {
      await provider.disconnect().catch(() => {})
      known.clear()
      baselined = false
      set({ status: 'disconnected', error: null, unread: 0, messages: [], toasts: [] })
    },

    /** Fetch unread mail; a message not seen before (after the first sync) becomes a pop-up. @returns {Promise<boolean>} success */
    async sync(signal) {
      if (state.status !== 'connected') return true
      try {
        const { unread, messages } = await provider.fetchUnread(signal)
        const list = messages.slice(0, MAX_MESSAGES).map(clean)
        const arrived = baselined ? list.filter((m) => !known.has(m.id)) : []
        list.forEach((m) => known.add(m.id))
        baselined = true
        set({ unread: Number.isFinite(unread) ? unread : list.length, messages: list, error: null })
        if (arrived.length) addToasts(arrived.slice(0, MAX_TOASTS))
        return true
      } catch (e) {
        if (e.name === 'AbortError') return true
        set({ error: e.message })
        return false
      }
    },

    /** Shows a sample pop-up (marked as such) without touching the unread count. */
    preview: () => addToasts([clean(sampleMessage(now()))], true),
    dismissToast: (id) => set({ toasts: state.toasts.filter((t) => t.id !== id) }),
    clearToasts: () => set({ toasts: [] }),
  }
}
