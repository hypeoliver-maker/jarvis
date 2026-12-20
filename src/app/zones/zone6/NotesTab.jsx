import { useEffect, useRef, useState } from 'react'
import { platform } from '../../../platform/index.js'

const KEY = 'jarvis.notes.v1'

// Single scratchpad, autosaved to the platform store shortly after you stop typing.
export default function NotesTab() {
  const [text, setText] = useState(() => {
    try {
      return platform.storage.getItem(KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [saved, setSaved] = useState(true)
  const first = useRef(true)

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setSaved(false)
    const id = setTimeout(() => {
      try {
        platform.storage.setItem(KEY, text)
        setSaved(true)
      } catch {
        /* storage unavailable: stays "unsaved" */
      }
    }, 400)
    return () => clearTimeout(id)
  }, [text])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Quick notes: theses, levels to watch, things to check..."
        aria-label="Notes"
        spellCheck={false}
        className="scroll-thin min-h-0 flex-1 resize-none bg-transparent p-3 text-xs leading-relaxed text-ink placeholder:text-ink-dim/50 focus:outline-none"
      />
      <p className="border-t border-arc/10 px-3 py-1 text-[10px] text-ink-dim">
        {saved ? 'SAVED' : 'SAVING...'} · {text.length} chars · stored on this computer
      </p>
    </div>
  )
}
