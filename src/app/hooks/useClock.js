import { useMemo, useSyncExternalStore } from 'react'

// One shared timer for every component that shows the time, running only while something is subscribed.
let current = Date.now()
let timer
const listeners = new Set()

function tick() {
  current = Date.now()
  listeners.forEach((fn) => fn())
  // Aim 20 ms past the boundary: a timer that fires a hair early would repeat the same second and then skip the next.
  timer = setTimeout(tick, 1000 - (current % 1000) + 20)
}

// Timers are throttled in hidden tabs: catch up the moment the tab is visible again.
const onVisible = () => {
  if (document.hidden) return
  clearTimeout(timer)
  tick()
}

function subscribe(fn) {
  listeners.add(fn)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', onVisible)
    tick()
  }
  return () => {
    listeners.delete(fn)
    if (!listeners.size) {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }
}

/** Current Date, re-rendered once per second on the second boundary. */
export function useClock() {
  const t = useSyncExternalStore(subscribe, () => current)
  return useMemo(() => new Date(t), [t])
}
