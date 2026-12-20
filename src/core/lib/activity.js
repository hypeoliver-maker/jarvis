// Tiny external store of "what is JARVIS doing right now": long-running work (feeds, imports, history builds)
// registers with begin(label) and calls the returned function when done; instant work (a terminal command) uses
// pulse(label). The AI-core HUD renders this - so its animation reflects real activity, never decoration.

export function createActivity(now = Date.now) {
  const tasks = new Map()
  const listeners = new Set()
  let seq = 0
  let pulseState = null // { label, until }
  let snap = { busy: 0, labels: [], pulse: null }

  const build = () => {
    const t = now()
    const pulse = pulseState && pulseState.until > t ? pulseState : null
    return { busy: tasks.size, labels: [...new Set(tasks.values())], pulse }
  }
  const emit = () => {
    snap = build()
    listeners.forEach((fn) => fn())
  }

  return {
    /** Mark work as started; call the returned function when it finishes (safe to call twice). */
    begin(label) {
      const id = ++seq
      tasks.set(id, label)
      emit()
      return () => {
        if (tasks.delete(id)) emit()
      }
    },
    /** Short burst of "thinking" (e.g. a terminal command). */
    pulse(label = 'PROCESSING', ms = 1200) {
      pulseState = { label, until: now() + ms }
      emit()
      setTimeout(emit, ms + 30).unref?.()
    },
    subscribe: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    getSnapshot: () => {
      // A pulse expires by the clock: rebuild once it has, so subscribers never see a stale one.
      if (snap.pulse && snap.pulse.until <= now()) snap = build()
      return snap
    },
  }
}

export const activity = createActivity()
