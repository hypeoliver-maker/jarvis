// The four authority levels (Kernel Decisions #1 and #2). Every kernel-visible operation declares exactly one of them, statically, when it
// is registered; neither a model, a tool result nor an operation's arguments can change it afterwards.

export const LEVELS = Object.freeze({ READ: 'read', ANALYZE: 'analyze', ASK: 'ask', EXECUTE: 'execute' })
export const VERDICTS = Object.freeze({ ALLOW: 'allow', ASK: 'ask', DENY: 'deny' })

const KNOWN = new Set(Object.values(LEVELS))
export const isLevel = (level) => KNOWN.has(level)

/**
 * What the kernel does with a request when no permission rule speaks (Kernel Decision #1): READ and ANALYZE are allowed, ASK needs
 * the user's approval, EXECUTE is blocked. Anything that is not one of the four levels is denied, never allowed.
 * @returns {'allow'|'ask'|'deny'}
 */
export function defaultVerdict(level) {
  if (level === LEVELS.READ || level === LEVELS.ANALYZE) return VERDICTS.ALLOW
  if (level === LEVELS.ASK) return VERDICTS.ASK
  return VERDICTS.DENY
}
