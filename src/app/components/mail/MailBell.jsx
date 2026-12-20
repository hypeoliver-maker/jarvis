import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Inbox, Mail, X } from 'lucide-react'
import { platform } from '../../../platform/index.js'
import { useMail } from '../../context/MailContext.jsx'
import { useUi } from '../../context/UiContext.jsx'

const GMAIL_INBOX = 'https://mail.google.com/mail/u/0/#inbox'
const ago = (t) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000))
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`
}

function openInbox(e) {
  if (platform.isDesktop) {
    e.preventDefault()
    platform.openExternal(GMAIL_INBOX)
  }
}

function PanelBody({ onClose }) {
  const mail = useMail()
  const { setSettingsTab, setSettingsOpen } = useUi()
  const connected = mail.status === 'connected'
  return (
    <div className="fixed inset-0 z-[72]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="Mail" className="panel absolute right-3 top-20 w-[min(22rem,calc(100vw-1.5rem))]">
        <header className="flex items-center justify-between border-b border-arc/15 px-3 py-2">
          <span className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-arc">
            <Mail size={13} aria-hidden /> {mail.providerLabel}
            <span className={`text-[10px] tracking-widest ${connected ? 'text-gain' : 'text-ink-dim'}`}>{connected ? `${mail.unread} UNREAD` : mail.available ? 'NOT CONNECTED' : 'COMING SOON'}</span>
          </span>
          <button type="button" onClick={onClose} className="p-1 text-ink-dim hover:text-arc" aria-label="Close" autoFocus>
            <X size={14} />
          </button>
        </header>

        {connected && mail.messages.length > 0 ? (
          <ul className="scroll-thin max-h-72 divide-y divide-arc/10 overflow-y-auto">
            {mail.messages.map((m) => (
              <li key={m.id} className="px-3 py-2 text-xs">
                <p className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-ink">{m.from}</span>
                  <span className="shrink-0 text-[10px] text-ink-dim">{ago(m.t)}</span>
                </p>
                <p className="truncate text-ink-dim">{m.subject}</p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="space-y-3 px-4 py-4 text-xs">
            <Inbox size={22} className="text-arc/50" aria-hidden />
            <p className="leading-relaxed text-ink">{connected ? 'No unread mail.' : `${mail.providerLabel} notifications are on the way.`}</p>
            {!connected && (
              <p className="leading-relaxed text-ink-dim">
                When the integration ships, new unread mail will pop up here on the dashboard - sender, subject and the first line - with an unread badge on this icon. It will be read-only: JARVIS will never send, delete or change mail.
              </p>
            )}
            {mail.error && <p role="alert" className="text-warn">{mail.error}</p>}
          </div>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-arc/15 px-3 py-2">
          <button type="button" onClick={mail.preview} className="btn-hud px-2.5 py-1 text-[11px] tracking-widest">
            PREVIEW NOTIFICATION
          </button>
          {connected ? (
            <a href={GMAIL_INBOX} target="_blank" rel="noopener noreferrer" onClick={openInbox} className="text-[11px] tracking-widest text-arc hover:underline">
              OPEN INBOX ↗
            </a>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose()
                setSettingsTab('alerts')
                setSettingsOpen(true)
              }}
              className="text-[11px] tracking-widest text-ink-dim hover:text-arc"
            >
              SETTINGS
            </button>
          )}
        </footer>
      </div>
    </div>
  )
}

// The mail indicator in the top bar: an envelope with the unread count, opening a small panel. Today it is a placeholder
// (Gmail is not connectable yet) but shows the notification design and lets you preview a pop-up.
export default function MailBell() {
  const mail = useMail()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const connected = mail.status === 'connected'
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)} className="btn-hud relative p-2" aria-label={connected ? `Mail: ${mail.unread} unread` : 'Mail (coming soon)'} aria-expanded={open} title={connected ? `${mail.unread} unread` : 'Mail - Gmail integration coming soon'}>
        <Mail size={16} />
        {connected && mail.unread > 0 && (
          <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-loss px-1 text-center text-[9px] font-bold leading-4 text-white shadow-[0_0_8px_var(--color-loss)]">{mail.unread > 99 ? '99+' : mail.unread}</span>
        )}
        {!connected && <Bell size={8} className="absolute -right-0.5 -top-0.5 text-ink-dim" aria-hidden />}
      </button>
      {open && createPortal(<PanelBody onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}
