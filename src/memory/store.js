import { encodeAll, encodeEntry, GENESIS, replay } from './journal.js'
import { LIMITS, MemoryError, requireEnv } from './schema.js'
import { applyEntry, cloneState, emptyState, prepare, proposalsAbout, redactEntries } from './state.js'

// The store: the one place that turns commands into journal lines and folds the journal into the state a caller can query (Phase 3,
// HANDOFF/05). Everything security- and shape-related already lives in state.js (prepare/applyEntry) and journal.js (the hash chain); this
// file's own job is narrower:
//   - write the journal line BEFORE the state changes ("journal first"), so a disk failure never leaves the two disagreeing
//   - serialise every write (commit, sweep, a repair) through one queue, so two calls at once cannot compute the same chain position
//   - turn a purge, an environment wipe, or a repair into a REWRITE of the whole collection (state.js decides what to redact or drop; this
//     file re-signs the result with encodeAll and folds it back with the same loader used at open())
//   - hand out snapshots nothing outside can mutate, and refuse every question that has no environment

const COLLECTION = 'memory'
const ITEM_OPS = ['item.create', 'item.update', 'item.delete', 'item.undelete']
const HOUSEKEEPING = Object.freeze({ type: 'system', reason: 'housekeeping' })

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const v of Object.values(value)) deepFreeze(v)
  }
  return value
}

/** A copy of a record nothing outside the store can change: the record itself is the memory. */
const snapshot = (record) => deepFreeze(structuredClone(record))

const unavailable = () => new MemoryError('store_unavailable', 'The memory could not be reached.')

/**
 * Reads a raw journal into { state, entries, issues, head }. Two passes: journal.replay() verifies the hash chain (a damaged line and
 * everything after it comes back as `issues`), then each chain-valid entry is folded with applyEntry() - a well-formed entry that is
 * impossible in the state built so far (an edit of an item that was never created) stops the fold there too, `invalid_operation` for that
 * line and `after_damage` for the rest, exactly like a chain break. Never throws: a totally empty or garbage journal just yields no entries.
 */
function deriveFromLines(rawLines) {
  const { entries: chainOk, quarantined: chainBad } = replay(rawLines)
  const state = emptyState()
  let good = 0
  let failed = false
  for (; good < chainOk.length; good++) {
    try {
      applyEntry(state, chainOk[good])
    } catch {
      failed = true
      break
    }
  }
  const headOf = (list) => (list.length ? { seq: list[list.length - 1].seq, hash: list[list.length - 1].hash } : { seq: 0, hash: GENESIS })
  if (!failed) return { state, entries: chainOk, issues: chainBad, head: headOf(chainOk) }
  const entries = chainOk.slice(0, good)
  const issues = [{ index: good, reason: 'invalid_operation' }]
  for (let i = good + 1; i < rawLines.length; i++) issues.push({ index: i, reason: 'after_damage' })
  return { state, entries, issues, head: headOf(entries) }
}

/** A raw journal line as a draft entry (no seq/prev/hash), or null if it is not even well-formed enough to try re-chaining. */
function extractDraft(line) {
  let obj
  try {
    obj = JSON.parse(line)
  } catch {
    return null
  }
  if (!isPlain(obj) || typeof obj.op !== 'string' || !obj.op || !isPlain(obj.actor) || typeof obj.actor.type !== 'string' || !Number.isFinite(obj.at)) return null
  return { at: obj.at, env: obj.env, actor: obj.actor, cause: obj.cause, op: obj.op, id: obj.id, rev: obj.rev, data: obj.data, redacted: obj.redacted }
}

/**
 * Opens the memory store: reads the journal off `lines` (a platform.records collection), verifies it, and returns a handle for the state it
 * folds to. `now` and `ids` are injected (tests; the platform's own by default in real use); `limits` overrides state.js's LIMITS.
 * @returns {Promise<object>} { commit, items, item, namespaces, proposals, history, integrity, sweep, resolveQuarantine }
 */
export async function openMemoryStore({ lines, now = Date.now, ids, limits }) {
  let raw
  try {
    raw = await lines.readAll(COLLECTION)
  } catch {
    throw unavailable()
  }
  let { state, entries, issues, head } = deriveFromLines(raw)

  // One queue for every write (commit, sweep, a repair), so two calls made at once never compute the same chain position. A failing task
  // never blocks the tasks after it: the queue itself always settles, the CALLER of the failing task sees its own rejection.
  let tail = Promise.resolve()
  function enqueue(task) {
    const run = tail.then(task)
    tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  function reloadFrom(newLines) {
    const derived = deriveFromLines(newLines)
    state = derived.state
    entries = derived.entries
    issues = derived.issues
    head = derived.head
  }

  function requireHealthy() {
    if (issues.length) throw new MemoryError('journal_damaged', 'The memory is read-only until the damaged journal is resolved.')
  }

  /** A purge (redacts the item and the proposals that carried its words in place) or an environment wipe (drops its entries outright), then
   * the new draft entry, re-signed as one fresh chain and written as a single rewrite - so a failure leaves the journal byte-for-byte as it
   * was, and a success is exactly what a reopen would fold. */
  async function compact(draft, compaction, result) {
    let newEntries
    if (compaction.wipeEnv !== undefined) {
      newEntries = [...entries.filter((e) => e.env !== compaction.wipeEnv), draft]
    } else {
      const itemIds = compaction.itemIds ?? []
      const proposalIds = new Set()
      for (const id of itemIds) for (const pid of proposalsAbout(entries, id)) proposalIds.add(pid)
      newEntries = [...redactEntries(entries, { itemIds, proposalIds: [...proposalIds] }), draft]
    }
    const newLines = encodeAll(newEntries)
    try {
      await lines.rewrite(COLLECTION, newLines)
    } catch {
      throw unavailable()
    }
    reloadFrom(newLines)
    return result
  }

  async function doCommit(command) {
    requireHealthy()
    const { draft, result, compaction } = prepare(state, command, { now, ids, limits })
    if (compaction) return compact(draft, compaction, result)
    const written = encodeEntry(draft, head)
    try {
      await lines.append(COLLECTION, written.line)
    } catch {
      throw unavailable()
    }
    applyEntry(state, written.entry)
    entries.push(written.entry)
    head = written.head
    return result
  }

  /** Expires proposals whose time ran out, purges tombstones whose undo window closed, and lets go of decided proposals whose grace period
   * passed - one rewrite for whatever is due, nothing written when nothing is. */
  async function doSweep() {
    requireHealthy()
    const t = now()
    const undoMs = limits?.undoMs ?? LIMITS.undoMs
    const proposalTtlMs = limits?.proposalTtlMs ?? LIMITS.proposalTtlMs
    const toExpire = [...state.proposals.values()].filter((p) => p.status === 'pending' && t >= p.expiresAt)
    const toPurge = [...state.items.values()].filter((it) => it.status === 'deleted' && t >= it.deletedAt + undoMs)
    const toRedact = [...state.proposals.values()].filter((p) => (p.status === 'rejected' || p.status === 'expired') && t >= p.decidedAt + proposalTtlMs)
    if (!toExpire.length && !toPurge.length && !toRedact.length) return { expired: 0, purged: 0, redacted: 0 }

    const proposalIds = new Set(toRedact.map((p) => p.id))
    const itemIds = toPurge.map((it) => it.id)
    for (const id of itemIds) for (const pid of proposalsAbout(entries, id)) proposalIds.add(pid)
    const redacted = redactEntries(entries, { itemIds, proposalIds: [...proposalIds] })
    const expireDrafts = toExpire.map((p) => ({ at: t, env: p.env, actor: HOUSEKEEPING, cause: 'sweep', op: 'proposal.expire', id: p.id }))
    const purgeDrafts = toPurge.map((it) => ({ at: t, env: it.env, actor: HOUSEKEEPING, cause: 'sweep', op: 'item.purge', id: it.id }))
    const newLines = encodeAll([...redacted, ...expireDrafts, ...purgeDrafts])
    try {
      await lines.rewrite(COLLECTION, newLines)
    } catch {
      throw unavailable()
    }
    reloadFrom(newLines)
    return { expired: toExpire.length, purged: toPurge.length, redacted: toRedact.length }
  }

  /** Resolves a damaged journal: "discard" keeps only what verified and drops the rest; "keep" tries to re-chain every line after the break,
   * in order, dropping only the ones that still make no sense once re-signed. Either way a `journal.repair` entry records what happened, and
   * the memory works again afterwards. */
  async function doResolve(mode) {
    if (!issues.length) throw new MemoryError('journal_healthy', 'There is nothing to resolve: the journal is healthy.')
    if (mode !== 'keep' && mode !== 'discard') throw new MemoryError('invalid_mode', 'Resolve a damaged journal with "keep" or "discard".')
    let freshRaw
    try {
      freshRaw = await lines.readAll(COLLECTION)
    } catch {
      throw unavailable()
    }
    const goodCount = entries.length
    const keptDrafts = []
    let kept = 0
    if (mode === 'keep') {
      let scratch = cloneState(state)
      for (let i = goodCount; i < freshRaw.length; i++) {
        const draft = extractDraft(freshRaw[i])
        if (!draft) continue
        try {
          const next = cloneState(scratch)
          applyEntry(next, draft)
          scratch = next
          keptDrafts.push(draft)
          kept++
        } catch {
          // a line that re-chains fine but still makes no sense here (its dependency was itself dropped) is dropped, not kept
        }
      }
    }
    const dropped = freshRaw.length - goodCount - kept
    const repairDraft = { at: now(), actor: { type: 'user' }, cause: 'journal-repair', op: 'journal.repair', data: { mode, kept, dropped } }
    const newLines = encodeAll([...entries, ...keptDrafts, repairDraft])
    try {
      await lines.rewrite(COLLECTION, newLines)
    } catch {
      throw unavailable()
    }
    reloadFrom(newLines)
    return { mode, kept, dropped }
  }

  function items(query) {
    const env = requireEnv(query?.env)
    const { namespace, status } = query ?? {}
    return [...state.items.values()].filter((r) => r.env === env && (namespace === undefined || r.namespace === namespace) && (status === undefined || r.status === status)).map(snapshot)
  }

  function item(env, id) {
    requireEnv(env)
    const record = state.items.get(id)
    return record && record.env === env ? snapshot(record) : null
  }

  function namespaces(env) {
    requireEnv(env)
    return [...state.namespaces.values()].filter((n) => n.env === env).map(snapshot)
  }

  function proposals(query) {
    const env = requireEnv(query?.env)
    const { status } = query ?? {}
    return [...state.proposals.values()].filter((p) => p.env === env && (status === undefined || p.status === status)).map(snapshot)
  }

  /** What was done to one item, in order: who, when, under what op and revision, with the words of each version that had any (a deletion
   * changes no text). Purged entries leave nothing here - that is the point of a purge. */
  function history(env, id) {
    requireEnv(env)
    return entries
      .filter((e) => !e.redacted && e.env === env && e.id === id && ITEM_OPS.includes(e.op))
      .map((e) => {
        const out = { seq: e.seq, at: e.at, actor: e.actor, cause: e.cause, op: e.op, rev: e.rev }
        if (typeof e.data?.text === 'string') out.text = e.data.text
        return deepFreeze(out)
      })
  }

  function integrity() {
    return { ok: issues.length === 0, issues: issues.map((i) => ({ ...i })), entries: entries.length }
  }

  return Object.freeze({
    commit: (command) => enqueue(() => doCommit(command)),
    sweep: () => enqueue(() => doSweep()),
    resolveQuarantine: (mode) => enqueue(() => doResolve(mode)),
    items,
    item,
    namespaces,
    proposals,
    history,
    integrity,
  })
}
