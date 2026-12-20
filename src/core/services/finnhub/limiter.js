// Sliding-window call budget: at most `max` acquisitions in any `windowMs`. Never blocks -
// callers that don't get a slot fall back to another provider instead of waiting.
export function createLimiter({ max, windowMs = 60_000, now = Date.now }) {
  let stamps = []
  const prune = () => {
    const cutoff = now() - windowMs
    stamps = stamps.filter((t) => t > cutoff)
  }
  return {
    tryAcquire() {
      prune()
      if (stamps.length >= max) return false
      stamps.push(now())
      return true
    },
    used() {
      prune()
      return stamps.length
    },
    max,
  }
}
