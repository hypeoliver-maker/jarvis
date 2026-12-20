import { createContext, useContext, useMemo, useState } from 'react'

// Which overlay is open. Lives in context so the terminal ("edit savings", "settings") and the
// portfolio cards can open the same modals.
const UiContext = createContext(null)

export function UiProvider({ children }) {
  const [editingId, setEditingId] = useState(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState('general')
  const value = useMemo(
    () => ({ editingId, openEditor: setEditingId, closeEditor: () => setEditingId(null), settingsOpen, setSettingsOpen, settingsTab, setSettingsTab, importOpen, openImport: () => setImportOpen(true), closeImport: () => setImportOpen(false) }),
    [editingId, settingsOpen, settingsTab, importOpen],
  )
  return <UiContext.Provider value={value}>{children}</UiContext.Provider>
}

export function useUi() {
  const ctx = useContext(UiContext)
  if (!ctx) throw new Error('useUi must be used inside <UiProvider>')
  return ctx
}
