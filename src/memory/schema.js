// The vocabulary of the memory engine (Phase 3, HANDOFF/05): what an environment, a kind, a trust tier, a namespace id and a ref are, and the
// limits everything is held to. Nothing here touches storage. The names are data the rest of the engine checks against, so a typo in a
// caller fails loudly instead of creating a record no rule knows about.

/** Decision D8: every namespace, item, proposal and conversation belongs to exactly one of these, and it never changes. There is NO default. */
export const ENVS = Object.freeze(['real', 'dummy'])
export const KINDS = Object.freeze(['fact', 'preference', 'decision', 'note'])
/** Who vouches for an item: `user` wrote it, `user_approved` was proposed by a model and approved verbatim, `assistant` was written by a model
 * under a standing rule (unverified), `external` came from another system (untrusted, never auto-injected). */
export const TRUST = Object.freeze(['user', 'user_approved', 'assistant', 'external'])
export const EGRESS = Object.freeze(['local-only', 'cloud-ok'])
export const INJECT = Object.freeze(['standing', 'retrieved', 'never'])

const DAY = 24 * 60 * 60 * 1000
export const LIMITS = Object.freeze({
  textMax: 300, // characters of one item
  tagsMax: 5,
  tagMax: 32,
  itemsPerEnv: 10_000,
  namespacesPerEnv: 64,
  proposalsPerRun: 3, // proposals one model run may queue
  pendingProposals: 20, // proposals waiting for the user, per environment
  proposalTtlMs: 14 * DAY, // a proposal nobody answered expires
  undoMs: 30 * DAY, // a deleted item can be brought back this long (decision D5)
  searchMax: 8, // hits one memory.search returns
})

/** A refused operation. `code` is for programs (stale_revision, trust_denied, duplicate, ...), `message` for people, `details` for what a
 * caller needs to recover (the revision that is current now, the id of the duplicate). */
export class MemoryError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'MemoryError'
    this.code = code
    this.details = details
  }
}

export const isEnv = (value) => typeof value === 'string' && ENVS.includes(value)

export function requireEnv(value) {
  if (!isEnv(value)) throw new MemoryError('invalid_env', `an environment is required and must be one of ${ENVS.join(', ')}`)
  return value
}

export const isNamespaceId = (value) => typeof value === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(value)

const REF = /^([a-z][a-z0-9-]{1,47})@([1-9][0-9]{0,5})$/

/** The reference a model sees for an item and cites when it asks to change it: the id AND the revision it saw (`m-7k2f@3`). */
export const refOf = (id, rev) => `${id}@${rev}`

/** @returns {{ id: string, rev: number } | null} */
export function parseRef(ref) {
  const match = typeof ref === 'string' ? REF.exec(ref) : null
  return match ? { id: match[1], rev: Number(match[2]) } : null
}
