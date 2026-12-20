import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { DangerButton, GhostButton } from '../components/ui/Controls.jsx'

// An in-app replacement for window.confirm(). The native dialog takes OS focus, and afterwards Electron on Windows leaves the page
// unable to receive typing until the window is blurred and focused again - so no text field in Settings worked after a "Remove account"
// or "Reset". This one is ordinary React: `if (await confirm('Remove it?')) ...`. Cancel has focus by default, Escape / a click outside
// cancels, Tab stays inside the dialog, and focus returns to where it was.

const ConfirmContext = createContext(null)

function ConfirmDialog({ message, confirmLabel, danger, close }) {
  const cancel = useRef(null)
  const ok = useRef(null)

  useEffect(() => {
    cancel.current?.focus()
    // Capture phase: the Settings drawer also listens for Escape, and must not close underneath this dialog.
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close(false)
      } else if (e.key === 'Tab') {
        e.preventDefault()
        ;(document.activeElement === cancel.current ? ok : cancel).current?.focus()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [close])

  const Confirm = danger ? DangerButton : GhostButton
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/70 p-4" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
      <div role="alertdialog" aria-modal="true" aria-label="Please confirm" aria-describedby="confirm-message" className="panel w-full max-w-md p-5">
        <p id="confirm-message" className="whitespace-pre-line text-xs leading-relaxed text-ink">
          {message}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <GhostButton ref={cancel} onClick={() => close(false)}>
            CANCEL
          </GhostButton>
          <Confirm ref={ok} onClick={() => close(true)}>
            {confirmLabel}
          </Confirm>
        </div>
      </div>
    </div>
  )
}

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null)
  const current = useRef(null) // the request being shown (its promise resolver)
  const opener = useRef(null) // what had focus before, to give it back

  const close = useCallback((answer) => {
    const r = current.current
    current.current = null
    setRequest(null)
    r?.resolve(answer)
    opener.current?.focus?.()
  }, [])

  /** @returns {Promise<boolean>} true = confirmed. A second question while one is open cancels the first. */
  const confirm = useCallback((message, { confirmLabel = 'CONFIRM', danger = true } = {}) => {
    current.current?.resolve(false)
    if (!current.current) opener.current = document.activeElement
    return new Promise((resolve) => {
      current.current = { resolve }
      setRequest({ message, confirmLabel, danger })
    })
  }, [])

  const value = useMemo(() => confirm, [confirm])
  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {request && <ConfirmDialog {...request} close={close} />}
    </ConfirmContext.Provider>
  )
}

export function useConfirm() {
  const ctx = useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm must be used inside <ConfirmProvider>')
  return ctx
}
