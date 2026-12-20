import { createContext, useContext, useMemo, useSyncExternalStore } from 'react'
import { createMailStore } from '../../core/services/mail/store.js'
import { usePollLoop } from '../hooks/usePollLoop.js'

// The mail store (core/services/mail) exposed to the UI: state via useSyncExternalStore, actions bound, and a poll loop that
// syncs unread mail once a mailbox is connected. Today no provider is available (Gmail is a placeholder), so it stays idle -
// but the pop-up notifications, the badge and the panel are all live and can be previewed.

const MailContext = createContext(null)
const SYNC_MS = 60_000

// One store for the app's lifetime.
const store = createMailStore()

export function MailProvider({ children }) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
  usePollLoop(() => store.sync(), state.status === 'connected' ? SYNC_MS : 0, [state.status])

  const value = useMemo(
    () => ({ ...state, connect: () => store.connect(), disconnect: () => store.disconnect(), preview: store.preview, dismissToast: store.dismissToast, clearToasts: store.clearToasts }),
    [state],
  )
  return <MailContext.Provider value={value}>{children}</MailContext.Provider>
}

export function useMail() {
  const ctx = useContext(MailContext)
  if (!ctx) throw new Error('useMail must be used inside <MailProvider>')
  return ctx
}
