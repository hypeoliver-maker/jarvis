import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useReducedMotion } from '../../hooks/useReducedMotion.js'

const PX_PER_SEC = 20

// Scrolls its content upward forever, seamlessly (the content is rendered twice and the track moves by one copy),
// and pauses while hovered. Only kicks in when the content overflows; otherwise, or with animations off /
// reduced motion, it is an ordinary manually scrollable box.
export default function AutoScroll({ className = '', children }) {
  const { settings } = useSettings()
  const reduced = useReducedMotion()
  const box = useRef(null)
  const content = useRef(null)
  const [overflow, setOverflow] = useState(0) // content height when it does not fit, else 0

  useEffect(() => {
    const measure = () => setOverflow(content.current.offsetHeight > box.current.clientHeight + 1 ? content.current.offsetHeight : 0)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box.current)
    ro.observe(content.current)
    return () => ro.disconnect()
  }, [])

  const run = overflow > 0 && settings.animations && !reduced
  return (
    <div ref={box} className={`auto-scroll-box min-h-0 flex-1 ${run ? 'overflow-hidden' : 'scroll-thin overflow-y-auto'} ${className}`}>
      <div className={run ? 'auto-scroll-track' : undefined} style={run ? { '--scroll-dist': `${overflow}px`, animationDuration: `${overflow / PX_PER_SEC}s` } : undefined}>
        <div ref={content}>{children}</div>
        {run && <div aria-hidden>{children}</div>}
      </div>
    </div>
  )
}
