// The journal: the append-only, hash-chained record that IS the memory store (Phase 3, HANDOFF/05). What the memory holds is the fold of these
// entries (state.js); every change is one line here first, so "who changed what, when and why" is never a separate log that could disagree.
//
// One entry is one line of JSON: { v, seq, at, env?, actor, cause, op, id?, rev?, data?, redacted?, prev, hash }. `env` (real or dummy, decision
// D8) sits at the top level of every memory entry, even a redacted one, so a whole environment can be attributed and wiped without ever
// reading content. `hash` covers the entry and the
// hash of the entry before it, so removing, reordering, duplicating or editing a line is noticed when the journal is read back (replay()).
// What that is worth, honestly: it is tamper-EVIDENT against accidents (a damaged disk, a half-written file) and against a hand edit. It is
// NOT tamper-PROOF: there is no secret key, so whoever can rewrite the whole file can write a consistent chain (encodeAll() does exactly
// that). Nothing in this file may be described as protection against a deliberate attacker with access to the files.
//
// Pure: no storage, no clock, no randomness. The store (store.js) reads and writes the lines; this file only knows their shape.

export const JOURNAL_VERSION = 1
export const GENESIS = '0'.repeat(14) // the "hash before the first entry"

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v))

/** cyrb53 (public domain, bryc): a fast 53-bit hash, as 14 hex characters. Not cryptographic - see the note at the top. Never change it:
 * it is written into every journal ever made. */
export function hash53(text) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}

function ordered(value) {
  if (value === null) return null
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return value
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('canonical: a journal only holds finite numbers')
      return value
    case 'undefined':
      return undefined
    case 'object': {
      if (Array.isArray(value)) return value.map((item) => (item === undefined ? null : ordered(item)))
      if (!isPlain(value)) throw new TypeError('canonical: only plain objects and arrays can be stored in a journal')
      const out = {}
      for (const key of Object.keys(value).sort()) {
        const item = ordered(value[key])
        if (item !== undefined) out[key] = item
      }
      return out
    }
    default:
      throw new TypeError(`canonical: ${typeof value} cannot be stored in a journal`)
  }
}

/** JSON with the keys in a fixed order, so the same content always gives the same text (and so the same hash). */
export const canonical = (value) => JSON.stringify(ordered(value))

const chainHash = (prev, body) => hash53(`${prev}\n${canonical(body)}`)

/**
 * Builds the next entry after `head` ({ seq, hash }; GENESIS and 0 for the first).
 * @param {{ at: number, env?: string, actor: { type: string }, cause?: string, op: string, id?: string, rev?: number, data?: object, redacted?: boolean }} draft
 * @returns {{ entry: object, line: string, head: { seq: number, hash: string } }}
 */
export function encodeEntry(draft, head) {
  if (!isPlain(draft) || typeof draft.op !== 'string' || !draft.op) throw new TypeError('a journal entry needs an op')
  if (!isPlain(draft.actor) || typeof draft.actor.type !== 'string') throw new TypeError('a journal entry needs an actor with a type')
  if (!Number.isFinite(draft.at)) throw new TypeError('a journal entry needs a time')
  const body = { v: JOURNAL_VERSION, seq: head.seq + 1, at: draft.at, env: draft.env, actor: draft.actor, cause: draft.cause, op: draft.op, id: draft.id, rev: draft.rev, data: draft.data, redacted: draft.redacted, prev: head.hash }
  const entry = { ...body, hash: chainHash(head.hash, body) }
  return { entry, line: canonical(entry), head: { seq: entry.seq, hash: entry.hash } }
}

function check(line, head) {
  let entry
  try {
    entry = JSON.parse(line)
  } catch {
    return { reason: 'unparsable' }
  }
  if (!isPlain(entry)) return { reason: 'not_an_entry' }
  if (entry.v !== JOURNAL_VERSION) return { reason: 'unknown_version' }
  const shaped = Number.isInteger(entry.seq) && Number.isFinite(entry.at) && isPlain(entry.actor) && typeof entry.actor.type === 'string' && typeof entry.op === 'string' && entry.op && typeof entry.prev === 'string' && typeof entry.hash === 'string'
  if (!shaped) return { reason: 'invalid_entry' }
  if (entry.seq !== head.seq + 1) return { reason: 'seq_gap' }
  if (entry.prev !== head.hash) return { reason: 'chain_broken' }
  const { hash, ...body } = entry
  if (hash !== chainHash(head.hash, body)) return { reason: 'hash_mismatch' }
  return { entry }
}

/**
 * Reads a journal back. Entries are accepted in order while the chain holds; the FIRST line that does not verify, and every line after it,
 * is quarantined (never applied, never thrown away: the caller decides what to do) - a single damaged line must not let later lines
 * through, because their meaning may depend on it.
 * @param {string[]} lines
 * @returns {{ entries: object[], quarantined: { index: number, reason: string }[], head: { seq: number, hash: string } }}
 *   reasons: unparsable, not_an_entry, unknown_version, invalid_entry, seq_gap, chain_broken, hash_mismatch, and after_damage for the rest
 */
export function replay(lines) {
  const entries = []
  const quarantined = []
  let head = { seq: 0, hash: GENESIS }
  let damaged = false
  lines.forEach((line, index) => {
    if (damaged) return void quarantined.push({ index, reason: 'after_damage' })
    const verdict = check(line, head)
    if (verdict.reason) {
      damaged = true
      return void quarantined.push({ index, reason: verdict.reason })
    }
    entries.push(verdict.entry)
    head = { seq: verdict.entry.seq, hash: verdict.entry.hash }
  })
  return { entries, quarantined, head }
}

/** Writes a whole list of entries again as one fresh chain, numbered from 1 (used when the journal is compacted or repaired). */
export function encodeAll(entries) {
  const lines = []
  let head = { seq: 0, hash: GENESIS }
  for (const entry of entries) {
    const { v: _v, seq: _seq, prev: _prev, hash: _hash, ...draft } = entry
    const written = encodeEntry(draft, head)
    lines.push(written.line)
    head = written.head
  }
  return lines
}
