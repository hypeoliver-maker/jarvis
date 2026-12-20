import { useEffect } from 'react'
import { Mail, X } from 'lucide-react'
import { platform } from '../../../platform/index.js'
import { useMail } from '../../context/MailContext.jsx'

const VISIBLE_MS = 9_000

function Toast({ toast, onDismiss }) {
  const { message: m, sample } = toast
  useEffect(() => {
    const id = setTimeout(onDismiss, VISIBLE_MS)
    return () => clearTimeout(id)
  }, [onDismiss])

  const open = (e) => {
    if (!m.url) return
    if (platform.isDesktop) {
      e.preventDefault()
      platform.openExternal(m.url)
    }
  }
  const Body = m.url ? 'a' : 'div'
  return (
    <li className="toast-in panel pointer-events-auto flex items-start gap-3 border border-arc/40 p-3 text-xs shadow-[0_0_28px_rgb(56_225_255/0.18)]" role="status">
      <Mail size={16} className="mt-0.5 shrink-0 text-arc" aria-hidden />
      <Body className="min-w-0 flex-1" {...(m.url ? { href: m.url, target: '_blank', rel: 'noopener noreferrer', onClick: open } : {})}>
        <p className="flex items-baseline justify-between gap-2">
          <span className="truncate text-ink">{m.from}</span>
          {sample && <span className="shrink-0 border border-warn/50 px-1 text-[9px] tracking-widest text-warn">SAMPLE</span>}
        </p>
        <p className="truncate text-ink">{m.subject}</p>
        {m.snippet && <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-ink-dim">{m.snippet}</p>}
      </Body>
      <button type="button" onClick={onDismiss} className="shrink-0 p-0.5 text-ink-dim hover:text-arc" aria-label="Dismiss notification">
        <X size={13} />
      </button>
    </li>
  )
}

// Pop-up notifications for new unread mail, stacked at the top right (newest first, at most three, each fades after a few seconds).
export default function MailToasts() {
  const { toasts, dismissToast } = useMail()
  if (!toasts.length) return null
  return (
    <ul className="pointer-events-none fixed right-3 top-20 z-[65] flex w-[min(22rem,calc(100vw-1.5rem))] flex-col gap-2" aria-live="polite" aria-label="New mail">
      {toasts.map((t) => (
        <Toast key={t.id} toast={t} onDismiss={() => dismissToast(t.id)} />
      ))}
    </ul>
  )
}
