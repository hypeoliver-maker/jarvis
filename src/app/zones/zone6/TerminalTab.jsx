import { useEffect, useRef, useState } from 'react'
import { ChevronRight, Loader2, Mic, MicOff } from 'lucide-react'
import { useTerminal } from '../../hooks/useTerminal.js'
import { useSpeechToText } from '../../hooks/useSpeechToText.js'

const TONES = { arc: 'text-arc', gain: 'text-gain', loss: 'text-loss', warn: 'text-warn', input: 'text-ink' }

/** Mic button: one control for all four voice-input states (idle/listening/processing/error - see core/services/stt/state.js). */
function MicButton({ stt }) {
  if (!stt.enabled || !stt.supported) return null

  const onClick = () => {
    if (stt.status === 'listening') stt.stop()
    else if (stt.status === 'processing') stt.cancel()
    else stt.start()
  }

  const label = { idle: 'Start voice input', listening: 'Stop recording', processing: 'Cancel transcription', error: 'Retry voice input' }[stt.status]
  const icon =
    stt.status === 'processing' ? (
      <Loader2 size={14} className="animate-spin text-arc" aria-hidden />
    ) : stt.status === 'error' ? (
      <MicOff size={14} className="text-warn" aria-hidden />
    ) : (
      <Mic size={14} className={stt.status === 'listening' ? 'text-loss' : 'text-ink-dim'} aria-hidden />
    )

  return (
    <button
      type="button"
      onClick={onClick}
      title={stt.status === 'error' ? stt.error?.message : label}
      aria-label={label}
      aria-pressed={stt.status === 'listening'}
      className={`flex shrink-0 items-center justify-center rounded-full p-1.5 transition-colors ${stt.status === 'listening' ? 'bg-loss/15 animate-pulse' : 'hover:bg-arc/10'}`}
    >
      {icon}
    </button>
  )
}

export default function TerminalTab() {
  const { lines, submit, history } = useTerminal()
  const stt = useSpeechToText()
  const [text, setText] = useState('')
  const cursor = useRef(null)
  const endRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' })
  }, [lines])

  // A finished transcription only fills the input - it is never sent on its own; the user reviews/edits it like anything typed.
  useEffect(() => {
    if (!stt.transcript) return
    setText(stt.transcript)
    inputRef.current?.focus()
  }, [stt.transcript])

  const onKeyDown = (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const h = history.current
    if (!h.length) return
    const next = e.key === 'ArrowUp' ? Math.max(0, (cursor.current ?? h.length) - 1) : Math.min(h.length, (cursor.current ?? h.length) + 1)
    cursor.current = next
    setText(h[next] ?? '')
  }

  const onSubmit = (e) => {
    e.preventDefault()
    submit(text)
    setText('')
    cursor.current = null
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="scroll-thin flex-1 overflow-y-auto px-3 py-2 font-mono text-xs leading-relaxed" role="log" aria-live="polite">
        {lines.map((l, i) => (
          <p key={i} className={`whitespace-pre-wrap break-words ${TONES[l.tone] ?? 'text-ink-dim'}`}>
            {l.text}
          </p>
        ))}
        <div ref={endRef} />
      </div>
      {stt.status === 'error' && (
        <p className="px-3 pt-1 text-[11px] leading-snug text-warn" role="alert">
          {stt.error?.message}
        </p>
      )}
      <form onSubmit={onSubmit} className="flex items-center gap-1 border-t border-arc/15 px-2 py-2">
        <ChevronRight size={14} className="shrink-0 text-arc" aria-hidden />
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={stt.status === 'listening' ? 'listening...' : stt.status === 'processing' ? 'transcribing...' : 'ask JARVIS... (try: networth)'}
          aria-label="Command input"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-xs text-ink caret-arc placeholder:text-ink-dim/50 focus:outline-none"
        />
        <MicButton stt={stt} />
      </form>
    </div>
  )
}
