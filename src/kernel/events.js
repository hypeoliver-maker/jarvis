// The kernel's event system and its in-memory audit log (Kernel Decision #3). Every request, kernel decision and execution attempt is
// recorded here BEFORE the action runs, and "recorded" means stored in this log, not merely announced to subscribers. Nothing is
// written to disk (durable audit storage is Phase 5). The log never drops or rewrites an entry: when it is full it refuses new ones,
// and the gate turns a refusal into "do not execute".

export const EVENT_TYPES = Object.freeze([
  'run.started',
  'run.finished',
  'context.supplied',
  'model.responded',
  'tool.requested',
  'authority.decided',
  'approval.requested',
  'execution.attempted',
  'execution.finished',
  'permission.granted',
  'permission.updated',
  'permission.revoked',
])
const KNOWN = new Set(EVENT_TYPES)

export class EventLogError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'EventLogError'
    this.code = code
  }
}

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

/**
 * @param {{ now?: () => number, capacity?: number }} [options] `now` is the clock (injectable for tests); `capacity` is the most events kept
 * @returns {{ record(event: object): object, events(): object[], subscribe(listener: (event: object) => void): () => void, readonly size: number }}
 */
export function createEventLog({ now = Date.now, capacity = 10000 } = {}) {
  const entries = []
  const listeners = new Set()
  return {
    /** Stores a frozen copy and returns it. Throws EventLogError when the event cannot be stored: the caller must then not act. */
    record(event) {
      if (!event || typeof event !== 'object' || !KNOWN.has(event.type)) throw new EventLogError('invalid_event', `unknown event type "${event?.type}"`)
      if (entries.length >= capacity) throw new EventLogError('log_full', 'the audit log is full')
      let recorded
      try {
        recorded = deepFreeze({ ...JSON.parse(JSON.stringify(event)), seq: entries.length + 1, at: now() })
      } catch (e) {
        throw new EventLogError('record_failed', `the event could not be recorded: ${e.message}`)
      }
      entries.push(recorded)
      for (const listener of [...listeners]) {
        try {
          listener(recorded)
        } catch {
          // a subscriber can never change, or block, what was recorded
        }
      }
      return recorded
    },
    events: () => entries.slice(),
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    get size() {
      return entries.length
    },
  }
}
