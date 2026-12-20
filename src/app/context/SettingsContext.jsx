import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { platform } from '../../platform/index.js'
import { DEFAULT_SETTINGS, sanitizeSettings } from '../../core/config/settings.js'

const KEY = 'jarvis.settings.v1'
const SettingsContext = createContext(null)

function load() {
  try {
    return sanitizeSettings(JSON.parse(platform.storage.getItem(KEY)))
  } catch {
    return DEFAULT_SETTINGS
  }
}

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(load)

  useEffect(() => {
    try {
      platform.storage.setItem(KEY, JSON.stringify(settings))
    } catch {
      /* storage unavailable - settings last for this session only */
    }
  }, [settings])

  // Animations off (user setting) pauses every CSS animation; the OS reduced-motion pref is handled in CSS.
  useEffect(() => {
    document.documentElement.dataset.motion = settings.animations ? 'on' : 'off'
  }, [settings.animations])

  const update = useCallback((patch) => setSettings((s) => sanitizeSettings({ ...s, ...patch })), [])
  const reset = useCallback(() => setSettings(DEFAULT_SETTINGS), [])

  const value = useMemo(() => ({ settings, update, reset }), [settings, update, reset])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings() {
  const ctx = useContext(SettingsContext)
  if (!ctx) throw new Error('useSettings must be used inside <SettingsProvider>')
  return ctx
}
