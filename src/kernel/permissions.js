import { defaultVerdict, VERDICTS } from './authority.js'
import { canonical, isPlainObject } from './schema.js'

// Permissions: what the USER has decided, layered on the static authority levels (Kernel Decisions #1-#3). Two handles come out of
// createPermissions() and they are deliberately different objects:
//   admin   the user's: grant, approveOnce, update, revoke, list. Whoever holds it IS the user. The run loop, the action gate, the
//           tool handlers and every model-facing value never receive it, so a model cannot create, change or escalate a permission.
//   policy  the kernel's: evaluate() a request, commit() an allowed one. It can change nothing but the "used" state of a one-time rule.
//
// A rule targets a platform, optionally one capability of it, optionally a scope (exact attribute values such as a recipient), and
// optionally one exact payload. Its effect is allow, deny or ask. The most specific matching rule wins (more constraints beat fewer,
// whatever order the rules were created in); at equal specificity the more restrictive effect wins (deny, then ask, then allow), and a
// persistent rule beats a one-time one. With no matching rule the level's default verdict applies (authority.js).
//
// Lifetimes: `persistent` stays valid until revoked; `once` is spent by its first use and can only allow (an approval). In Phase 1 both
// live in memory only: "persistent" means "until revoked", not "on disk" (Kernel Decision #3: no persistent storage yet).
//
// Every allow rule must name a capability: a platform-wide allow would be a broad permission, and Kernel Decision #2 wants narrow grants.

const EFFECTS = new Set(['allow', 'deny', 'ask'])
const LIFETIMES = new Set(['persistent', 'once'])
const RESTRICTIVENESS = { deny: 3, ask: 2, allow: 1 }
const ID = /^[a-z][a-z0-9_-]*$/
const ATTRIBUTE = /^[A-Za-z][A-Za-z0-9_]*$/
const SPEC_KEYS = new Set(['effect', 'platform', 'capability', 'scope', 'exact', 'lifetime', 'note'])
const PATCH_KEYS = new Set(['effect', 'capability', 'scope', 'note'])
const MAX_SCOPE_ATTRIBUTES = 8
const MAX_NOTE = 200

export class PermissionError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'PermissionError'
    this.code = code
  }
}
const bad = (code, message) => {
  throw new PermissionError(code, message)
}

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

/** Checks a whole rule definition and returns it normalized, or throws PermissionError. */
function normalize(spec) {
  if (!isPlainObject(spec)) bad('invalid_rule', 'a permission must be an object')
  for (const key of Object.keys(spec)) if (!SPEC_KEYS.has(key)) bad('invalid_rule', `"${key}" is not a permission field`)
  const { effect, platform, capability, scope = {}, exact, lifetime = 'persistent', note } = spec
  if (!EFFECTS.has(effect)) bad('invalid_rule', 'effect must be allow, deny or ask')
  if (typeof platform !== 'string' || !ID.test(platform)) bad('invalid_rule', 'platform must be a lower-case id')
  if (capability !== undefined && (typeof capability !== 'string' || !ID.test(capability))) bad('invalid_rule', 'capability must be a lower-case id')
  if (effect === 'allow' && capability === undefined) bad('allow_needs_capability', 'an allow rule must name one capability: a platform-wide allow is not a narrow grant')
  if (!LIFETIMES.has(lifetime)) bad('invalid_rule', 'lifetime must be persistent or once')
  if (lifetime === 'once' && effect !== 'allow') bad('invalid_rule', 'a one-time permission can only allow')
  if (!isPlainObject(scope)) bad('invalid_rule', 'scope must be an object')
  const attributes = Object.entries(scope)
  if (attributes.length > MAX_SCOPE_ATTRIBUTES) bad('invalid_rule', `a scope has at most ${MAX_SCOPE_ATTRIBUTES} attributes`)
  for (const [key, value] of attributes) {
    if (!ATTRIBUTE.test(key)) bad('invalid_rule', `"${key}" is not a valid scope attribute name`)
    const primitive = typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    if (!primitive) bad('invalid_rule', `scope attribute "${key}" must be a string, a number or a boolean`)
  }
  let exactKey
  if (exact !== undefined) {
    if (capability === undefined) bad('invalid_rule', 'an exact payload needs a capability')
    try {
      exactKey = canonical(exact)
    } catch (e) {
      bad('invalid_rule', `exact payload: ${e.message}`)
    }
  }
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_NOTE)) bad('invalid_rule', `note must be a string of at most ${MAX_NOTE} characters`)
  return { effect, platform, capability, scope: { ...scope }, exact: exactKey === undefined ? undefined : JSON.parse(exactKey), exactKey, lifetime, note }
}

const view = (r) =>
  deepFreeze({
    id: r.id,
    effect: r.effect,
    platform: r.platform,
    capability: r.capability,
    scope: { ...r.scope },
    exact: r.exactKey,
    lifetime: r.lifetime,
    note: r.note,
    status: r.status,
    revision: r.revision,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  })

const specificity = (r) => 1 + Number(r.capability !== undefined) + Object.keys(r.scope).length + Number(r.exactKey !== undefined)
const rank = (a, b) =>
  specificity(b) - specificity(a) || RESTRICTIVENESS[b.effect] - RESTRICTIVENESS[a.effect] || Number(a.lifetime === 'once') - Number(b.lifetime === 'once') || a.seq - b.seq

/**
 * @param {{ now?: () => number, log?: { record(event: object): object } }} [options] `log` receives an event for every grant, edit and revocation
 * @returns {{ admin: object, policy: { evaluate(query: object): object, commit(decision: object): boolean } }}
 */
export function createPermissions({ now = Date.now, log } = {}) {
  const rules = new Map()
  let seq = 0
  const audit = (event) => log?.record(event) // throws when the log cannot record

  const applies = (r, { tool, scope, argsKey }) =>
    r.status === 'active' &&
    r.platform === tool.platform &&
    (r.capability === undefined || r.capability === tool.capability) &&
    Object.entries(r.scope).every(([key, value]) => Object.hasOwn(scope, key) && scope[key] === value) &&
    (r.exactKey === undefined || r.exactKey === argsKey)

  const issued = new WeakMap() // decision -> the request it answered: only decisions minted by evaluate() can be committed

  /**
   * The verdict for one request. Pure: it consumes nothing, so a failed audit record cannot burn a one-time approval.
   * @param {{ tool: { platform: string, capability: string, authority: string }, scope?: object, argsKey?: string }} query
   */
  function evaluate({ tool, scope = {}, argsKey }) {
    const query = { tool: { platform: tool.platform, capability: tool.capability, authority: tool.authority }, scope: { ...scope }, argsKey }
    const winner = [...rules.values()].filter((r) => applies(r, query)).sort(rank)[0]
    const decision = deepFreeze(
      winner
        ? { verdict: winner.effect, reason: 'rule', level: tool.authority, ruleId: winner.id, lifetime: winner.lifetime }
        : { verdict: defaultVerdict(tool.authority), reason: 'level_default', level: tool.authority },
    )
    issued.set(decision, query)
    return decision
  }

  /**
   * Spends the rule behind an allow decision (a one-time rule is used up here). False means: do not execute. Only a decision this policy
   * issued counts, and it is checked again against the rules as they are NOW: a permission revoked, edited or overruled in the meantime
   * (say, by a subscriber while the attempt was being recorded) voids the verdict.
   */
  function commit(decision) {
    const query = issued.get(decision)
    if (!query || decision.verdict !== VERDICTS.ALLOW) return false
    const fresh = evaluate(query)
    if (fresh.verdict !== VERDICTS.ALLOW || fresh.ruleId !== decision.ruleId) return false
    if (decision.ruleId === undefined) return true // the default policy allowed it: nothing to spend
    const rule = rules.get(decision.ruleId)
    if (rule.lifetime === 'once') {
      rule.status = 'used'
      rule.updatedAt = now()
    }
    return true
  }

  const policy = { evaluate, commit }

  const admin = {
    /** Creates a permission. Throws PermissionError for an invalid rule, or when the change cannot be recorded (no record, no permission). */
    grant(spec) {
      const n = normalize(spec)
      const at = now()
      const rule = { id: `perm-${seq + 1}`, seq: seq + 1, ...n, status: 'active', revision: 1, createdAt: at, updatedAt: at }
      audit({ type: 'permission.granted', ruleId: rule.id, effect: rule.effect, platform: rule.platform, capability: rule.capability, scope: rule.scope, lifetime: rule.lifetime, exact: rule.exactKey !== undefined })
      seq += 1
      rules.set(rule.id, rule)
      return view(rule)
    },
    /** The user's answer to an `approval.requested` event: allow exactly that payload, once. */
    approveOnce({ tool, args, note } = {}) {
      const dot = typeof tool === 'string' ? tool.indexOf('.') : -1
      if (dot < 1 || dot === tool.length - 1) bad('invalid_rule', 'approveOnce needs a "platform.capability" tool name')
      return admin.grant({ effect: 'allow', platform: tool.slice(0, dot), capability: tool.slice(dot + 1), exact: args ?? {}, lifetime: 'once', ...(note !== undefined && { note }) })
    },
    /** Edits effect, capability, scope or note of an active permission. Nothing else can be edited, and a revoked one cannot be revived. */
    update(id, patch) {
      const rule = rules.get(id)
      if (!rule) bad('unknown_permission', `there is no permission "${id}"`)
      if (rule.status !== 'active') bad('not_active', `permission "${id}" is ${rule.status}`)
      if (!isPlainObject(patch)) bad('invalid_patch', 'the change must be an object')
      for (const key of Object.keys(patch)) if (!PATCH_KEYS.has(key)) bad('invalid_patch', `"${key}" cannot be edited`)
      const n = normalize({ effect: rule.effect, platform: rule.platform, capability: rule.capability, scope: rule.scope, exact: rule.exact, lifetime: rule.lifetime, note: rule.note, ...patch })
      const at = now()
      audit({ type: 'permission.updated', ruleId: id, effect: n.effect, capability: n.capability, scope: n.scope, revision: rule.revision + 1 })
      Object.assign(rule, n, { revision: rule.revision + 1, updatedAt: at })
      return view(rule)
    },
    /** @returns {boolean} false when there was nothing active to revoke. A full or broken audit log never blocks a revocation. */
    revoke(id) {
      const rule = rules.get(id)
      if (!rule || rule.status !== 'active') return false
      rule.status = 'revoked'
      rule.updatedAt = now()
      try {
        audit({ type: 'permission.revoked', ruleId: id })
      } catch {
        // revoking makes the system safer: it is never held up by the audit log
      }
      return true
    },
    /** Every permission ever created, oldest first, with its status (active, used or revoked). Frozen copies. */
    list: () => [...rules.values()].map(view),
  }

  return Object.freeze({ admin: Object.freeze(admin), policy: Object.freeze(policy) })
}
