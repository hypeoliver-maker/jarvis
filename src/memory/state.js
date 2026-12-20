import { mergeNamespace, normalizeNamespace } from './namespaces.js'
import { cleanText } from './sanitize.js'
import { ENVS, KINDS, LIMITS, MemoryError, requireEnv, TRUST } from './schema.js'

// The rules of the memory engine (Phase 3, HANDOFF/05), as two pure halves:
//   prepare(state, command, ctx)  judges a COMMAND ("the user edits this item", "a model proposes this") against the state as it is now and
//                                 either throws a MemoryError or returns the journal entry to write, plus the result for the caller
//   applyEntry(state, entry)      folds one journal entry into the state (used live after an entry is written, and at load to rebuild the
//                                 state from the whole journal; the two must agree, and the tests check that they do)
// Nothing here touches storage, a clock or randomness: the store (store.js) writes the entries, the caller injects `now` and `ids`.
//
// The security rules live HERE, not in the callers, so a caller that gets one wrong is refused anyway:
//   - who may write what: trust is derived from the actor, the source and the namespace (checkTrust) - a model can never mint a `user` item
//   - environments never mix: every lookup is by (env, id); a record of the other environment is "not found"; a dummy account's data cannot enter
//     a real namespace and the reverse (decision D8). An account is provenance: it is checked against the environment and never grants anything
//   - every change to an item names the revision it was made against, so a stale approval cannot overwrite a newer edit
//   - words are cleaned, credential-shaped text is refused, duplicates are refused, and the numbers of things are capped

export class JournalError extends Error {
  constructor(message) {
    super(message)
    this.name = 'JournalError'
    this.code = 'invalid_operation'
  }
}

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v))
const fail = (code, message, details) => {
  throw new MemoryError(code, message, details)
}

export const emptyState = () => ({ items: new Map(), namespaces: new Map(), proposals: new Map() })

/** An independent copy (records are plain data, so a structured clone is exact). */
export function cloneState(state) {
  const copy = (map) => new Map([...map].map(([key, value]) => [key, structuredClone(value)]))
  return { items: copy(state.items), namespaces: copy(state.namespaces), proposals: copy(state.proposals) }
}

// ------------------------------------------------------------------------------------------------------------------ small validators
const ID_LIKE = /^[A-Za-z0-9._:@/-]{1,64}$/
const CAUSE = /^[a-z0-9_.:-]{1,60}$/
const ACTOR_FIELDS = { user: [], call: ['callId', 'runId', 'agentId', 'conversationId', 'turnSeq'], system: ['reason'] }
const SOURCE_TYPES = ['user_command', 'model_proposal', 'rule_write', 'import']
const SOURCE_FIELDS = ['conversationId', 'turnSeq', 'runId', 'callId', 'proposalId', 'tool', 'agentId', 'edited', 'account']
const PROPOSAL_SOURCE_FIELDS = ['conversationId', 'turnSeq', 'runId', 'callId', 'tool', 'agentId']
const seqOk = (v) => Number.isInteger(v) && v >= 0 && v <= 1e9

function checkActor(actor) {
  const allowed = ACTOR_FIELDS[actor?.type]
  if (!isPlain(actor) || !allowed) fail('invalid_actor', 'an actor is { type: "user" }, { type: "call", ... } or { type: "system", ... }')
  const out = { type: actor.type }
  for (const [key, value] of Object.entries(actor)) {
    if (key === 'type') continue
    const ok = allowed.includes(key) && (key === 'turnSeq' ? seqOk(value) : typeof value === 'string' && ID_LIKE.test(value))
    if (!ok) fail('invalid_actor', `the actor field "${key}" is not valid`)
    out[key] = value
  }
  return out
}

function checkAccount(account, env) {
  const ok = isPlain(account) && Object.keys(account).every((k) => ['integration', 'accountId', 'kind'].includes(k)) && typeof account.integration === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(account.integration) && typeof account.accountId === 'string' && /^[A-Za-z0-9._:@+-]{1,80}$/.test(account.accountId) && ENVS.includes(account.kind)
  if (!ok) fail('invalid_source', 'an account is { integration, accountId, kind: "real" | "dummy" }')
  // Decision D8: identity is provenance and must agree with the environment; it is never a reason to allow anything.
  if (account.kind !== env) fail('env_mismatch', 'the account belongs to the other environment: its data cannot be stored here')
  return { integration: account.integration, accountId: account.accountId, kind: account.kind }
}

function checkSource(source, env, allowed = SOURCE_FIELDS) {
  if (!isPlain(source) || !SOURCE_TYPES.includes(source.type)) fail('invalid_source', `a source needs a type: ${SOURCE_TYPES.join(', ')}`)
  const out = { type: source.type }
  for (const [key, value] of Object.entries(source)) {
    if (key === 'type') continue
    if (!allowed.includes(key)) fail('invalid_source', `a source has no field "${key}"`)
    if (key === 'account') out.account = checkAccount(value, env)
    else if (key === 'turnSeq') seqOk(value) ? (out.turnSeq = value) : fail('invalid_source', 'turnSeq must be a whole number')
    else if (key === 'edited') typeof value === 'boolean' ? (out.edited = value) : fail('invalid_source', 'edited must be true or false')
    else typeof value === 'string' && ID_LIKE.test(value) ? (out[key] = value) : fail('invalid_source', `the source field "${key}" is not valid`)
  }
  return out
}

// WHO may write an item at which trust level, from what source. The only legal combinations; anything else is refused whatever the caller says.
const LEGAL = [
  ['user', 'user', 'user_command'], // the user wrote it
  ['user', 'user_approved', 'model_proposal'], // a model proposed it, the user approved those words
  ['user', 'user', 'model_proposal'], // a model proposed it, the user changed the words
  ['call', 'assistant', 'rule_write'], // a model wrote it under a standing rule the user created
  ['system', 'external', 'import'], // trusted sync code brought it from another system
]

function checkTrust(actor, trust, source, namespace) {
  const legal = TRUST.includes(trust) && LEGAL.some(([who, level, from]) => who === actor.type && level === trust && from === source.type)
  if (!legal) fail('trust_denied', 'that actor may not write an item with that trust from that source')
  if (source.type === 'model_proposal' && !source.proposalId) fail('trust_denied', 'an item that came from a proposal must say which one')
  if (trust === 'assistant' && !namespace.assistantWritable) fail('trust_denied', `the namespace "${namespace.id}" does not let an assistant write into it`)
}

function words(value) {
  const cleaned = cleanText(value)
  if (!cleaned.ok) fail(cleaned.code, cleaned.message)
  return cleaned.text
}

function tagsOf(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > LIMITS.tagsMax) fail('invalid_tags', `at most ${LIMITS.tagsMax} tags`)
  const out = []
  for (const raw of value) {
    const cleaned = typeof raw === 'string' ? cleanText(raw, { max: LIMITS.tagMax }) : { ok: false }
    const tag = cleaned.ok ? cleaned.text.toLowerCase() : ''
    if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,31}$/u.test(tag)) fail('invalid_tags', `a tag is 1-${LIMITS.tagMax} letters, digits, spaces, hyphens or underscores`)
    if (!out.includes(tag)) out.push(tag)
  }
  return out
}

const kindOf = (kind) => (KINDS.includes(kind) ? kind : fail('invalid_kind', `a kind is one of ${KINDS.join(', ')}`))
const pinnedOf = (value) => (typeof value === 'boolean' ? value : fail('invalid_field', 'pinned must be true or false'))
function untilOf(value, now) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= now) fail('invalid_field', 'validUntil must be a time in the future')
  return value
}

const namespaceOf = (state, env, id) => state.namespaces.get(`${env}/${id}`) ?? fail('unknown_namespace', `There is no namespace "${String(id).slice(0, 40)}" in the ${env} environment.`)

function itemOf(state, env, id) {
  const item = typeof id === 'string' ? state.items.get(id) : undefined
  return item && item.env === env ? item : fail('not_found', 'There is no such item.')
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase()
function refuseDuplicate(state, env, namespace, text, exceptId) {
  for (const item of state.items.values()) {
    if (item.env === env && item.namespace === namespace && item.status === 'active' && item.id !== exceptId && same(item.text, text)) fail('duplicate', 'Those words are already saved here.', { existingId: item.id })
  }
}

const countIn = (map, env, keep = () => true) => [...map.values()].filter((r) => r.env === env && keep(r)).length

function freshId(state, make) {
  for (let i = 0; i < 8; i++) {
    const id = make()
    if (!state.items.has(id) && !state.proposals.has(id)) return id
  }
  return fail('id_exhausted', 'no free id could be made')
}

// ------------------------------------------------------------------------------------------------------------------ prepare
const limitsOf = (ctx) => ({ ...LIMITS, ...(ctx.limits ?? {}) })
const entry = (c, env, op, extra) => ({ at: c.now, env, actor: c.actor, cause: c.cause, op, ...extra })

function expectRev(cmd, item) {
  if (cmd.expectedRev !== undefined && cmd.expectedRev !== item.rev) fail('stale_revision', `That item has changed: the current revision is ${item.rev}.`, { currentRev: item.rev })
}

/** A model (actor `call`) may act only on notes an assistant wrote, in a namespace the user still lets an assistant write into. */
function callMayTouch(state, cmd, item, c) {
  if (c.actor.type !== 'call') return
  const namespace = state.namespaces.get(`${item.env}/${item.namespace}`)
  if (item.trust !== 'assistant' || !namespace?.assistantWritable) fail('trust_denied', 'a model may only change the notes an assistant wrote, in a namespace that allows it')
  if (cmd.expectedRev === undefined) fail('invalid_patch', 'a model must say which revision of the item it saw')
}

const HANDLERS = {
  'ns.set'(state, cmd, c) {
    if (c.actor.type !== 'user') fail('not_allowed', 'only the user configures namespaces')
    const spec = cmd.spec
    const env = requireEnv(spec?.env)
    const key = `${env}/${spec?.id}`
    const existing = state.namespaces.get(key)
    let record
    if (existing) {
      const { env: _env, id: _id, ...patch } = spec
      record = mergeNamespace(existing, patch)
      if (JSON.stringify(record) === JSON.stringify(existing)) fail('no_change', 'The namespace already has those settings.')
    } else {
      record = normalizeNamespace(spec)
      if (countIn(state.namespaces, env) >= c.limits.namespacesPerEnv) fail('limit_reached', `An environment holds at most ${c.limits.namespacesPerEnv} namespaces.`)
    }
    return { draft: entry(c, env, 'ns.set', { id: key, data: record }), result: record }
  },

  'item.create'(state, cmd, c) {
    const env = requireEnv(cmd.env)
    const namespace = namespaceOf(state, env, cmd.namespace)
    const kind = kindOf(cmd.kind)
    const text = words(cmd.text)
    const tags = tagsOf(cmd.tags)
    const pinned = cmd.pinned === undefined ? false : pinnedOf(cmd.pinned)
    const validUntil = untilOf(cmd.validUntil, c.now)
    const source = checkSource(cmd.source, env)
    checkTrust(c.actor, cmd.trust, source, namespace)
    if (countIn(state.items, env) >= c.limits.itemsPerEnv) fail('limit_reached', `An environment holds at most ${c.limits.itemsPerEnv} items.`)
    refuseDuplicate(state, env, namespace.id, text)
    const id = freshId(state, c.ids.item)
    return { draft: entry(c, env, 'item.create', { id, rev: 1, data: { env, namespace: namespace.id, kind, text, tags, trust: cmd.trust, source, pinned, validUntil } }), result: { id, rev: 1 } }
  },

  'item.update'(state, cmd, c) {
    const env = requireEnv(cmd.env)
    const item = itemOf(state, env, cmd.id)
    if (item.status !== 'active') fail('not_active', 'That item has been deleted.')
    callMayTouch(state, cmd, item, c)
    expectRev(cmd, item)
    const patch = cmd.patch
    if (!isPlain(patch) || !Object.keys(patch).length || Object.keys(patch).some((k) => !['text', 'tags', 'pinned', 'validUntil'].includes(k))) fail('invalid_patch', 'a change is { text?, tags?, pinned?, validUntil? } with at least one of them')
    if (c.actor.type === 'call' && Object.keys(patch).some((k) => k !== 'text')) fail('not_allowed', 'a model may change the text only')
    const changes = {}
    if (patch.text !== undefined) {
      const text = words(patch.text)
      if (text !== item.text) changes.text = text
    }
    if (patch.tags !== undefined) {
      const tags = tagsOf(patch.tags)
      if (JSON.stringify(tags) !== JSON.stringify(item.tags)) changes.tags = tags
    }
    if (patch.pinned !== undefined) {
      const pinned = pinnedOf(patch.pinned)
      if (pinned !== item.pinned) changes.pinned = pinned
    }
    if (patch.validUntil !== undefined) {
      const validUntil = untilOf(patch.validUntil, c.now)
      if (validUntil !== item.validUntil) changes.validUntil = validUntil
    }
    if (!Object.keys(changes).length) fail('no_change', 'Nothing would change.')
    if (changes.text !== undefined) {
      refuseDuplicate(state, env, item.namespace, changes.text, item.id)
      if (c.actor.type === 'user' && item.trust !== 'user') changes.trust = 'user' // the user's own words now
    }
    return { draft: entry(c, env, 'item.update', { id: item.id, rev: item.rev + 1, data: { ...changes, prevRev: item.rev } }), result: { id: item.id, rev: item.rev + 1 } }
  },

  'item.delete'(state, cmd, c) {
    const env = requireEnv(cmd.env)
    const item = itemOf(state, env, cmd.id)
    if (c.actor.type === 'system') fail('not_allowed', 'the system does not delete items')
    if (item.status !== 'active') fail('not_active', 'That item has already been deleted.')
    callMayTouch(state, cmd, item, c)
    expectRev(cmd, item)
    return { draft: entry(c, env, 'item.delete', { id: item.id, rev: item.rev + 1, data: { prevRev: item.rev } }), result: { id: item.id, rev: item.rev + 1 } }
  },

  'item.undelete'(state, cmd, c) {
    const env = requireEnv(cmd.env)
    const item = itemOf(state, env, cmd.id)
    if (c.actor.type !== 'user') fail('not_allowed', 'only the user brings an item back')
    if (item.status !== 'deleted') fail('not_deleted', 'That item is not deleted.')
    return { draft: entry(c, env, 'item.undelete', { id: item.id, rev: item.rev + 1, data: { prevRev: item.rev } }), result: { id: item.id, rev: item.rev + 1 } }
  },

  'item.purge'(state, cmd, c) {
    const env = requireEnv(cmd.env)
    const item = itemOf(state, env, cmd.id)
    if (c.actor.type === 'call') fail('not_allowed', 'a model cannot purge')
    return { draft: entry(c, env, 'item.purge', { id: item.id }), result: { id: item.id }, compaction: { itemIds: [item.id] } }
  },

  'proposal.create'(state, cmd, c) {
    if (c.actor.type === 'user') fail('not_allowed', 'the user writes directly; only a model or the system proposes')
    const env = requireEnv(cmd.env)
    const kind = cmd.kind
    const shape = { remember: ['namespace', 'kind', 'text'], update: ['namespace', 'id', 'rev', 'text'], forget: ['namespace', 'id', 'rev'] }[kind]
    const raw = cmd.payload
    if (!shape || !isPlain(raw) || Object.keys(raw).length !== shape.length || !shape.every((k) => Object.hasOwn(raw, k))) fail('invalid_payload', 'that is not a proposal this memory understands')
    if (cmd.source?.type !== 'model_proposal') fail('invalid_source', 'a proposal comes from a model')
    const source = checkSource(cmd.source, env, PROPOSAL_SOURCE_FIELDS)
    const taint = cmd.taint === undefined ? { external: false } : isPlain(cmd.taint) && typeof cmd.taint.external === 'boolean' && Object.keys(cmd.taint).length === 1 ? { external: cmd.taint.external } : fail('invalid_payload', 'taint is { external: true | false }')
    const namespace = namespaceOf(state, env, raw.namespace)
    const payload = { namespace: namespace.id }
    if (kind === 'remember') {
      payload.kind = kindOf(raw.kind)
      payload.text = words(raw.text)
      refuseDuplicate(state, env, namespace.id, payload.text)
    } else {
      if (!Number.isInteger(raw.rev) || raw.rev < 1) fail('invalid_payload', 'rev must be the revision the model saw')
      const item = itemOf(state, env, raw.id)
      if (item.namespace !== namespace.id) fail('not_found', 'There is no such item.')
      if (item.status !== 'active') fail('not_active', 'That item has been deleted.')
      if (item.rev !== raw.rev) fail('stale_revision', `That item has changed: the current revision is ${item.rev}.`, { currentRev: item.rev })
      payload.id = item.id
      payload.rev = raw.rev
      if (kind === 'update') {
        payload.text = words(raw.text)
        if (payload.text === item.text) fail('no_change', 'Nothing would change.')
      }
    }
    const key = `${kind}|${payload.namespace}|${payload.id ?? ''}|${(payload.text ?? '').toLowerCase()}`
    const pending = [...state.proposals.values()].filter((p) => p.env === env && p.status === 'pending')
    const twin = pending.find((p) => `${p.kind}|${p.payload.namespace}|${p.payload.id ?? ''}|${(p.payload.text ?? '').toLowerCase()}` === key)
    if (twin) fail('duplicate', 'That is already waiting for the user.', { existingId: twin.id })
    if (source.runId && pending.filter((p) => p.source.runId === source.runId).length >= c.limits.proposalsPerRun) fail('run_limit', `One run may propose at most ${c.limits.proposalsPerRun} things.`)
    if (pending.length >= c.limits.pendingProposals) fail('queue_full', `${c.limits.pendingProposals} proposals are already waiting for the user.`)
    const id = freshId(state, c.ids.proposal)
    const expiresAt = c.now + c.limits.proposalTtlMs
    return { draft: entry(c, env, 'proposal.create', { id, data: { kind, payload, source, taint, expiresAt } }), result: { id, expiresAt } }
  },

  'proposal.accept'(state, cmd, c) {
    if (c.actor.type !== 'user') fail('not_allowed', 'only the user answers a proposal')
    const env = requireEnv(cmd.env)
    const proposal = proposalOf(state, env, cmd.id)
    if (proposal.status !== 'pending') fail('not_pending', 'That proposal has already been answered.')
    if (c.now >= proposal.expiresAt) fail('expired', 'That proposal has expired.')
    const edited = cmd.editedText !== undefined
    if (edited && proposal.kind === 'forget') fail('invalid_edit', 'there is no text to edit in a request to forget')
    const text = edited ? words(cmd.editedText) : proposal.payload.text
    const trust = edited ? 'user' : 'user_approved'
    const { payload } = proposal
    let effect
    let itemId
    let rev
    if (proposal.kind === 'remember') {
      const namespace = namespaceOf(state, env, payload.namespace)
      if (countIn(state.items, env) >= c.limits.itemsPerEnv) fail('limit_reached', `An environment holds at most ${c.limits.itemsPerEnv} items.`)
      refuseDuplicate(state, env, namespace.id, text)
      itemId = freshId(state, c.ids.item)
      rev = 1
      const { runId, callId, conversationId, turnSeq, tool, agentId } = proposal.source
      const source = { type: 'model_proposal', proposalId: proposal.id, ...Object.fromEntries(Object.entries({ runId, callId, conversationId, turnSeq, tool, agentId }).filter(([, v]) => v !== undefined)), edited }
      effect = { op: 'item.create', id: itemId, rev, data: { namespace: namespace.id, kind: payload.kind, text, tags: [], trust, source, pinned: false, validUntil: null } }
    } else {
      const item = itemOf(state, env, payload.id)
      if (item.status !== 'active') fail('not_active', 'That item has been deleted.')
      if (item.rev !== payload.rev) fail('stale_revision', `That item has changed since it was proposed: the current revision is ${item.rev}.`, { currentRev: item.rev })
      itemId = item.id
      rev = item.rev + 1
      if (proposal.kind === 'update') {
        refuseDuplicate(state, env, item.namespace, text, item.id)
        effect = { op: 'item.update', id: itemId, rev, data: { text, trust, prevRev: item.rev } }
      } else effect = { op: 'item.delete', id: itemId, rev, data: { prevRev: item.rev } }
    }
    return { draft: entry(c, env, 'proposal.accept', { id: proposal.id, data: { itemId, edited, effect } }), result: { proposalId: proposal.id, itemId, rev, edited } }
  },

  'proposal.reject'(state, cmd, c) {
    if (c.actor.type !== 'user') fail('not_allowed', 'only the user answers a proposal')
    const env = requireEnv(cmd.env)
    const proposal = proposalOf(state, env, cmd.id)
    if (proposal.status !== 'pending') fail('not_pending', 'That proposal has already been answered.')
    return { draft: entry(c, env, 'proposal.reject', { id: proposal.id }), result: { id: proposal.id } }
  },

  'proposal.expire'(state, cmd, c) {
    if (c.actor.type !== 'system') fail('not_allowed', 'only the system expires a proposal')
    const env = requireEnv(cmd.env)
    const proposal = proposalOf(state, env, cmd.id)
    if (proposal.status !== 'pending') fail('not_pending', 'That proposal has already been answered.')
    if (c.now < proposal.expiresAt) fail('not_expired', 'That proposal has not expired yet.')
    return { draft: entry(c, env, 'proposal.expire', { id: proposal.id }), result: { id: proposal.id } }
  },

  'env.wipe'(state, cmd, c) {
    if (c.actor.type !== 'user') fail('not_allowed', 'only the user wipes an environment')
    const env = requireEnv(cmd.env)
    if (cmd.confirm !== env) fail('confirmation_required', `Type the name of the environment ("${env}") to confirm that everything in it is erased.`)
    return { draft: entry(c, env, 'env.wipe', { data: { env } }), result: { env }, compaction: { wipeEnv: env } }
  },
}

function proposalOf(state, env, id) {
  const proposal = typeof id === 'string' ? state.proposals.get(id) : undefined
  return proposal && proposal.env === env ? proposal : fail('not_found', 'There is no such proposal.')
}

/**
 * Judges a command against the state and returns what to write: { draft, result, compaction? }. Never changes `state`.
 * `draft` goes to the journal (encodeEntry); `compaction` (purge, environment wipe) means the store must rewrite the journal instead of
 * only appending. Throws MemoryError with a code the caller can act on.
 * @param {{ now: () => number, ids: { item: () => string, proposal: () => string }, limits?: object }} ctx
 */
export function prepare(state, command, ctx) {
  const handler = Object.hasOwn(HANDLERS, command?.op) ? HANDLERS[command.op] : null
  if (!handler) fail('unknown_op', `"${String(command?.op).slice(0, 40)}" is not something the memory can do`)
  const actor = checkActor(command.actor)
  if (command.cause !== undefined && (typeof command.cause !== 'string' || !CAUSE.test(command.cause))) fail('invalid_cause', 'a cause is a short lower-case reason')
  return handler(state, command, { now: ctx.now(), ids: ctx.ids, limits: limitsOf(ctx), actor, cause: command.cause ?? command.op })
}

// ------------------------------------------------------------------------------------------------------------------ applyEntry
const bad = (message) => {
  throw new JournalError(message)
}

function createItem(state, e, id, rev, data) {
  if (!isPlain(data) || data.env !== e.env) bad('an item must belong to the environment of its entry')
  if (state.items.has(id)) bad(`the item ${id} already exists`)
  if (!state.namespaces.has(`${data.env}/${data.namespace}`)) bad(`the namespace ${data.namespace} does not exist`)
  if (rev !== 1) bad('a new item starts at revision 1')
  state.items.set(id, { id, env: data.env, namespace: data.namespace, kind: data.kind, text: data.text, tags: data.tags ?? [], status: 'active', rev: 1, trust: data.trust, source: data.source ?? {}, pinned: data.pinned ?? false, validUntil: data.validUntil ?? null, createdAt: e.at, updatedAt: e.at, deletedAt: null })
}

function changeItem(state, e, op, id, rev, data) {
  const item = state.items.get(id)
  if (!item || item.env !== e.env) bad(`the item ${id} does not exist`)
  if (rev !== item.rev + 1) bad(`the item ${id} is at revision ${item.rev}, not ${rev - 1}`)
  if (op === 'item.undelete') {
    if (item.status !== 'deleted') bad('only a deleted item can be brought back')
    Object.assign(item, { status: 'active', deletedAt: null })
  } else {
    if (item.status !== 'active') bad('a deleted item cannot be changed')
    if (op === 'item.delete') Object.assign(item, { status: 'deleted', deletedAt: e.at })
    else for (const key of ['text', 'tags', 'pinned', 'validUntil', 'trust']) if (data?.[key] !== undefined) item[key] = data[key]
  }
  item.rev = rev
  item.updatedAt = e.at
}

function decide(state, e, status) {
  const proposal = state.proposals.get(e.id)
  if (!proposal || proposal.env !== e.env) bad(`the proposal ${e.id} does not exist`)
  if (proposal.status !== 'pending') bad(`the proposal ${e.id} was already answered`)
  proposal.status = status
  proposal.decidedAt = e.at
  return proposal
}

/** Folds one journal entry into `state` (mutating it). Throws JournalError for an entry that is impossible in this state. */
export function applyEntry(state, e) {
  if (e.redacted === true) return // its content was purged: it no longer means anything
  switch (e.op) {
    case 'ns.set': {
      let record
      try {
        record = normalizeNamespace(e.data)
      } catch {
        return bad('a namespace entry holds an invalid namespace')
      }
      if (record.env !== e.env) bad('a namespace must belong to the environment of its entry')
      state.namespaces.set(`${record.env}/${record.id}`, record)
      return
    }
    case 'item.create':
      return createItem(state, e, e.id, e.rev, e.data)
    case 'item.update':
    case 'item.delete':
    case 'item.undelete':
      return changeItem(state, e, e.op, e.id, e.rev, e.data)
    case 'item.purge':
      return void state.items.delete(e.id)
    case 'proposal.create': {
      const d = e.data
      if (!isPlain(d) || state.proposals.has(e.id)) bad('a proposal entry is malformed or repeated')
      state.proposals.set(e.id, { id: e.id, env: e.env, kind: d.kind, payload: d.payload, source: d.source, taint: d.taint, status: 'pending', createdAt: e.at, expiresAt: d.expiresAt, decidedAt: null, resultId: null, edited: false })
      return
    }
    case 'proposal.accept': {
      const proposal = state.proposals.get(e.id)
      if (!proposal || proposal.env !== e.env || proposal.status !== 'pending' || !isPlain(e.data?.effect)) bad(`the proposal ${e.id} cannot be accepted`)
      const { effect } = e.data
      if (effect.op === 'item.create') createItem(state, e, effect.id, effect.rev, { env: e.env, ...effect.data })
      else if (effect.op === 'item.update' || effect.op === 'item.delete') changeItem(state, e, effect.op, effect.id, effect.rev, effect.data)
      else bad('a proposal can only create, update or delete an item')
      decide(state, e, 'accepted')
      proposal.resultId = e.data.itemId
      proposal.edited = e.data.edited === true
      return
    }
    case 'proposal.reject':
      return void decide(state, e, 'rejected')
    case 'proposal.expire':
      return void decide(state, e, 'expired')
    case 'env.wipe': {
      const env = e.data?.env
      for (const map of [state.items, state.namespaces, state.proposals]) for (const [key, record] of map) if (record.env === env) map.delete(key)
      return
    }
    case 'journal.repair':
      return
    default:
      return bad(`an entry with an operation nobody knows: ${String(e.op).slice(0, 40)}`)
  }
}

// ------------------------------------------------------------------------------------------------------------------ purging
const lower = (text) => String(text).toLowerCase()

/**
 * The proposals that carry words of an item: the one that created it, any that asked to change or forget it, and any (of any status) that
 * proposed the same words it ever had. A purge removes all of them together with the item, so the words are nowhere in the journal.
 * @returns {Set<string>} proposal ids
 */
export function proposalsAbout(entries, itemId) {
  const wordings = new Set()
  const found = new Set()
  for (const e of entries) {
    if (e.redacted) continue
    if ((e.op === 'item.create' || e.op === 'item.update') && e.id === itemId && typeof e.data?.text === 'string') wordings.add(lower(e.data.text))
    if (e.op === 'proposal.accept' && e.data?.itemId === itemId) {
      found.add(e.id)
      if (typeof e.data.effect?.data?.text === 'string') wordings.add(lower(e.data.effect.data.text))
    }
  }
  for (const e of entries) {
    if (e.redacted || e.op !== 'proposal.create') continue
    const payload = e.data?.payload
    if (payload?.id === itemId || (typeof payload?.text === 'string' && wordings.has(lower(payload.text)))) found.add(e.id)
  }
  return found
}

/** The journal with the content of some items and proposals removed. Who did what, and when, stays (seq, time, environment, actor, operation, id). */
export function redactEntries(entries, { itemIds = [], proposalIds = [] } = {}) {
  const items = new Set(itemIds)
  const proposals = new Set(proposalIds)
  return entries.map((e) => {
    const hit = (e.op.startsWith('item.') && e.op !== 'item.purge' && items.has(e.id)) || (e.op.startsWith('proposal.') && proposals.has(e.id))
    return hit ? { ...e, data: undefined, redacted: true } : e
  })
}
