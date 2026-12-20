import { useEffect, useRef, useState } from 'react'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useReducedMotion } from '../../hooks/useReducedMotion.js'

// Scrolls its content sideways forever, seamlessly (the content is rendered twice and the track moves by one copy), and pauses
// while hovered. Only kicks in when the content is wider than the box; otherwise, or with animations off / reduced motion, it
// is static (and clips). The horizontal twin of AutoScroll.
export default function Marquee({ children, speed = 42, className = '' }) {
  const { settings } = useSettings()
  const reduced = useReducedMotion()
  const box = useRef(null)
  const content = useRef(null)
  const [overflow, setOverflow] = useState(0) // content width when it does not fit, else 0

  useEffect(() => {
    const measure = () => setOverflow(content.current.offsetWidth > box.current.clientWidth + 1 ? content.current.offsetWidth : 0)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(box.current)
    ro.observe(content.current)
    return () => ro.disconnect()
  }, [])

  const run = overflow > 0 && settings.animations && !reduced
  return (
    <div ref={box} className={`marquee-box overflow-hidden ${className}`}>
      <div className={`flex w-max ${run ? 'marquee-track' : ''}`} style={run ? { '--marquee-dist': `${overflow}px`, animationDuration: `${overflow / speed}s` } : undefined}>
        <div ref={content} className="flex shrink-0 items-center whitespace-nowrap">
          {children}
        </div>
        {run && (
          <div className="flex shrink-0 items-center whitespace-nowrap" aria-hidden>
            {children}
          </div>
        )}
      </div>
    </div>
  )
}
