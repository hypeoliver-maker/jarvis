import { useSyncExternalStore } from 'react'
import { finnhub } from '../../core/services/finnhub/client.js'
import { finnhubKey } from '../../core/services/finnhub/keyStore.js'

/** Saved key + live client state (status, calls this minute, cooldown). Re-renders on change. */
export function useFinnhub() {
  const key = useSyncExternalStore(finnhubKey.subscribe, finnhubKey.get)
  const state = useSyncExternalStore(finnhub.subscribe, finnhub.getState)
  return { key, hasKey: key !== '', state }
}
