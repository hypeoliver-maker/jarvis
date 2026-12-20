import { describe, expect, it } from 'vitest'
import { createIds } from './ids.js'
import { MemoryError } from './schema.js'
import { applyEntry, cloneState, emptyState, JournalError, prepare, proposalsAbout, redactEntries } from './state.js'

// The rules of the memory engine: what each command means, who may issue it, and what a journal entry does to the state. Expected values
// are hand-derived literals. `world()` is a real state driven through the real prepare() and applyEntry(): nothing here is a mock.

const USER = { type: 'user' }
const CALL = { type: 'call', callId: 'call-1', runId: 'run-1' }
const SYSTEM = { type: 'system', reason: 'test' }
const T0 = 1_000_000
const DAY = 24 * 60 * 60 * 1000

function world({ limits } = {}) {
  let clock = T0
  let seq = 0
  let n = 0
  const ids = createIds({ now: () => clock, random: () => ((n++ * 7919) % 1679616) / 1679616 })
  const ctx = { now: () => clock, ids, limits }
  const state = emptyState()
  const entries = []
  const w = {
    state,
    ctx,
    entries,
    tick: (ms = 1000) => void (clock += ms),
    commit(command) {
      const out = prepare(state, command, ctx)
      if (out.draft) {
        const entry = { v: 1, seq: ++seq, prev: 'p', hash: 'h', ...out.draft }
        applyEntry(state, entry)
        entries.push(entry)
      }
      return out
    },
  }
  for (const spec of [{ env: 'real', id: 'general', inject: 'standing' }, { env: 'real', id: 'notes', assistantWritable: true }, { env: 'dummy', id: 'general' }]) w.commit({ op: 'ns.set', actor: USER, spec })
  return w
}

const create = (over = {}) => ({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'preference', text: 'I prefer short answers.', trust: 'user', source: { type: 'user_command' }, ...over })
const codeOf = (fn) => {
  try {
    fn()
    return null
  } catch (e) {
    return e instanceof MemoryError ? e.code : `not a MemoryError: ${e?.message}`
  }
}
const plain = (state) => ({ items: [...state.items].sort(), namespaces: [...state.namespaces].sort(), proposals: [...state.proposals].sort() })
const propose = (over = {}) => ({ op: 'proposal.create', actor: SYSTEM, env: 'real', kind: 'remember', payload: { namespace: 'general', kind: 'fact', text: 'My sister is Sofie.' }, source: { type: 'model_proposal', runId: 'run-7', callId: 'call-3' }, taint: { external: false }, ...over })

describe('namespaces', () => {
  it('a new namespace is recorded under its environment and id', () => {
    const w = world()
    const { draft, result } = w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'travel', inject: 'never' } })
    expect(draft).toMatchObject({ op: 'ns.set', env: 'real', id: 'real/travel', actor: USER })
    expect(result).toEqual({ env: 'real', id: 'travel', label: 'travel', egress: 'local-only', inject: 'never', assistantWritable: false })
    expect(w.state.namespaces.get('real/travel')).toEqual(result)
  })

  it('the same id in the two environments is two separate namespaces', () => {
    const w = world()
    expect(w.state.namespaces.get('real/general').inject).toBe('standing')
    expect(w.state.namespaces.get('dummy/general').inject).toBe('retrieved')
  })

  it('changing a namespace changes only what was named, and refuses a change that changes nothing', () => {
    const w = world()
    const { result } = w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'general', egress: 'cloud-ok' } })
    expect(result).toMatchObject({ egress: 'cloud-ok', inject: 'standing' })
    expect(codeOf(() => w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'general', egress: 'cloud-ok' } }))).toBe('no_change')
  })

  it('only the user configures namespaces', () => {
    const w = world()
    for (const actor of [CALL, SYSTEM]) expect(codeOf(() => w.commit({ op: 'ns.set', actor, spec: { env: 'real', id: 'x' } }))).toBe('not_allowed')
  })

  it('an environment holds a limited number of namespaces', () => {
    const w = world({ limits: { namespacesPerEnv: 3 } })
    w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'a' } }) // real now has 3
    expect(codeOf(() => w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'b' } }))).toBe('limit_reached')
    expect(() => w.commit({ op: 'ns.set', actor: USER, spec: { env: 'dummy', id: 'a' } })).not.toThrow() // the dummy environment has its own room
  })

  it('an invalid namespace or environment is refused', () => {
    const w = world()
    expect(codeOf(() => w.commit({ op: 'ns.set', actor: USER, spec: { env: 'prod', id: 'x' } }))).toBe('invalid_env')
    expect(codeOf(() => w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'Bad Id' } }))).toBe('invalid_namespace')
  })
})

describe('creating items', () => {
  it('stores what the user wrote: revision 1, active, trust user, times from the clock, nothing pinned', () => {
    const w = world()
    const { draft, result } = w.commit(create({ cause: 'typed_command' }))
    expect(result).toEqual({ id: result.id, rev: 1 })
    expect(result.id).toMatch(/^m-/)
    expect(draft).toMatchObject({ op: 'item.create', env: 'real', rev: 1, id: result.id, actor: USER, cause: 'typed_command', at: T0 })
    expect(w.state.items.get(result.id)).toEqual({ id: result.id, env: 'real', namespace: 'general', kind: 'preference', text: 'I prefer short answers.', tags: [], status: 'active', rev: 1, trust: 'user', source: { type: 'user_command' }, pinned: false, validUntil: null, createdAt: T0, updatedAt: T0, deletedAt: null })
  })

  it('cleans the text like every stored text', () => {
    const w = world()
    const { result } = w.commit(create({ text: '  Two   spaces\n' }))
    expect(w.state.items.get(result.id).text).toBe('Two spaces')
  })

  it.each([
    ['text that is empty', { text: '   ' }, 'empty'],
    ['text over the limit', { text: 'a'.repeat(301) }, 'too_long'],
    ['text that looks like a credential', { text: 'my password is hunter2!' }, 'secret_shaped'],
    ['text that is not a string', { text: 5 }, 'not_text'],
    ['an unknown kind', { kind: 'secret' }, 'invalid_kind'],
    ['an unknown environment', { env: 'staging' }, 'invalid_env'],
    ['no environment at all (there is no default)', { env: undefined }, 'invalid_env'],
    ['a namespace that does not exist', { namespace: 'nope' }, 'unknown_namespace'],
    ['a pinned flag that is not a boolean', { pinned: 'yes' }, 'invalid_field'],
    ['an expiry in the past', { validUntil: T0 - 1 }, 'invalid_field'],
    ['an expiry that is not a number', { validUntil: '2030-01-01' }, 'invalid_field'],
    ['six tags', { tags: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'invalid_tags'],
    ['a tag that is too long', { tags: ['x'.repeat(33)] }, 'invalid_tags'],
    ['a tag that is not text', { tags: [5] }, 'invalid_tags'],
    ['tags that are not a list', { tags: 'travel' }, 'invalid_tags'],
    ['a source with a field it does not know', { source: { type: 'user_command', role: 'admin' } }, 'invalid_source'],
    ['a source without a type', { source: {} }, 'invalid_source'],
    ['a source with a run id that is not an id', { source: { type: 'user_command', runId: 'run 1; drop' } }, 'invalid_source'],
    ['a source with a negative turn', { source: { type: 'user_command', turnSeq: -1 } }, 'invalid_source'],
  ])('refuses %s, and changes nothing', (_what, over, code) => {
    const w = world()
    const before = plain(w.state)
    expect(codeOf(() => prepare(w.state, create(over), w.ctx))).toBe(code)
    expect(plain(w.state)).toEqual(before)
  })

  it('keeps tags lower-case, trimmed and without repeats', () => {
    const w = world()
    const { result } = w.commit(create({ tags: ['Travel', ' plans ', 'travel'] }))
    expect(w.state.items.get(result.id).tags).toEqual(['travel', 'plans'])
  })

  it('keeps a pin and an expiry in the future', () => {
    const w = world()
    const { result } = w.commit(create({ pinned: true, validUntil: T0 + DAY }))
    expect(w.state.items.get(result.id)).toMatchObject({ pinned: true, validUntil: T0 + DAY })
  })

  it('a namespace that exists only in the other environment is "unknown", and the answer never mentions the other environment', () => {
    const w = world()
    let error
    try {
      prepare(w.state, create({ env: 'dummy', namespace: 'notes' }), w.ctx) // `notes` exists only in real
    } catch (e) {
      error = e
    }
    expect(error.code).toBe('unknown_namespace')
    expect(error.message).not.toMatch(/real/)
  })

  it('an environment holds a limited number of items, counted per environment', () => {
    const w = world({ limits: { itemsPerEnv: 2 } })
    w.commit(create({ text: 'one' }))
    w.commit(create({ text: 'two' }))
    expect(codeOf(() => w.commit(create({ text: 'three' })))).toBe('limit_reached')
    expect(() => w.commit(create({ env: 'dummy', text: 'three' }))).not.toThrow()
  })

  it('refuses the same words twice in one namespace, whatever the case or spacing, and names the item that already has them', () => {
    const w = world()
    const first = w.commit(create({ text: 'I prefer SHORT answers.' })).result
    let error
    try {
      w.commit(create({ text: 'i prefer   short answers.' }))
    } catch (e) {
      error = e
    }
    expect(error.code).toBe('duplicate')
    expect(error.details).toEqual({ existingId: first.id })
    expect(() => w.commit(create({ namespace: 'notes', text: 'i prefer short answers.' }))).not.toThrow() // another namespace: fine
    expect(() => w.commit(create({ env: 'dummy', text: 'i prefer short answers.' }))).not.toThrow() // another environment: fine
  })

  it('a deleted item does not block its words from being saved again', () => {
    const w = world()
    const first = w.commit(create({ text: 'Same words.' })).result
    w.commit({ op: 'item.delete', actor: USER, env: 'real', id: first.id })
    expect(() => w.commit(create({ text: 'Same words.' }))).not.toThrow()
  })

  it('a bad actor is refused before anything else', () => {
    const w = world()
    for (const actor of [undefined, null, {}, { type: 'admin' }, { type: 'call', callId: 5 }, { type: 'user', extra: 1 }, { type: 'call', callId: 'c'.repeat(65) }, { type: 'call', turnSeq: -1 }]) {
      expect(codeOf(() => prepare(w.state, create({ actor }), w.ctx))).toBe('invalid_actor')
    }
  })

  it('an unknown operation is refused', () => {
    expect(codeOf(() => prepare(world().state, { op: 'item.explode', actor: USER }, world().ctx))).toBe('unknown_op')
  })
})

// The store enforces the mapping from WHO wrote an item to HOW MUCH it is trusted, so a handler that gets it wrong still cannot mint a
// `user` item. Exactly five combinations are legal; all 48 are tried.
describe('who may write which trust level (decision D4)', () => {
  const ACTORS = { user: USER, call: CALL, system: SYSTEM }
  const TRUSTS = ['user', 'user_approved', 'assistant', 'external']
  const SOURCES = { user_command: { type: 'user_command' }, model_proposal: { type: 'model_proposal', proposalId: 'p-1' }, rule_write: { type: 'rule_write' }, import: { type: 'import' } }
  const LEGAL = new Set(['user|user|user_command', 'user|user_approved|model_proposal', 'user|user|model_proposal', 'call|assistant|rule_write', 'system|external|import'])
  const cases = Object.keys(ACTORS).flatMap((actor) => TRUSTS.flatMap((trust) => Object.keys(SOURCES).map((source) => [actor, trust, source])))

  it('covers every combination', () => {
    expect(cases).toHaveLength(48)
  })

  it.each(cases)('actor %s, trust %s, source %s', (actor, trust, source) => {
    const w = world()
    const legal = LEGAL.has(`${actor}|${trust}|${source}`)
    const attempt = () => prepare(w.state, create({ actor: ACTORS[actor], trust, source: SOURCES[source], namespace: 'notes' }), w.ctx)
    if (legal) expect(attempt).not.toThrow()
    else expect(codeOf(attempt)).toBe('trust_denied')
  })

  it('an assistant writes only into a namespace the user marked assistant-writable', () => {
    const w = world()
    const attempt = (namespace) => () => prepare(w.state, create({ actor: CALL, trust: 'assistant', source: { type: 'rule_write' }, namespace }), w.ctx)
    expect(attempt('notes')).not.toThrow()
    expect(codeOf(attempt('general'))).toBe('trust_denied')
  })

  it('an account in the source never grants anything: it only has to agree with the environment (decision D8)', () => {
    const w = world()
    const imported = (account, env = 'dummy') => create({ actor: SYSTEM, trust: 'external', env, namespace: 'general', source: { type: 'import', account } })
    const dummyAccount = { integration: 'gmail', accountId: 'test-1', kind: 'dummy' }
    expect(() => prepare(w.state, imported(dummyAccount), w.ctx)).not.toThrow()
    expect(codeOf(() => prepare(w.state, imported({ ...dummyAccount, kind: 'real' }), w.ctx))).toBe('env_mismatch') // a real account's data into a dummy namespace
    expect(codeOf(() => prepare(w.state, imported(dummyAccount, 'real'), w.ctx))).toBe('env_mismatch') // a dummy account's data into a real namespace
    expect(codeOf(() => prepare(w.state, imported({ ...dummyAccount, kind: 'sandbox' }), w.ctx))).toBe('invalid_source')
    // ...and the same account by the wrong actor is still refused: identity is not authority
    expect(codeOf(() => prepare(w.state, create({ actor: USER, trust: 'external', env: 'dummy', source: { type: 'import', account: dummyAccount } }), w.ctx))).toBe('trust_denied')
  })
})

describe('updating items', () => {
  const made = (over) => {
    const w = world()
    const { result } = w.commit(create(over))
    return { w, id: result.id }
  }
  const update = (id, patch, over = {}) => ({ op: 'item.update', actor: USER, env: 'real', id, patch, ...over })

  it('a new revision replaces the text and keeps the old one only in the journal', () => {
    const { w, id } = made()
    w.tick()
    const { draft, result } = w.commit(update(id, { text: 'New words.' }))
    expect(result).toEqual({ id, rev: 2 })
    expect(draft).toMatchObject({ op: 'item.update', id, rev: 2, env: 'real', data: { text: 'New words.', prevRev: 1 } })
    expect(w.state.items.get(id)).toMatchObject({ text: 'New words.', rev: 2, createdAt: T0, updatedAt: T0 + 1000, trust: 'user' })
  })

  it('when the user edits words an assistant or a proposal wrote, the item becomes the user\'s own (trust user)', () => {
    const w = world()
    const { result } = w.commit(create({ actor: CALL, trust: 'assistant', source: { type: 'rule_write' }, namespace: 'notes', text: 'The assistant guessed this.' }))
    w.commit(update(result.id, { text: 'The user corrected this.' }))
    expect(w.state.items.get(result.id).trust).toBe('user')
  })

  it('changing only tags or the pin does not change who vouches for the words', () => {
    const w = world()
    const { result } = w.commit(create({ actor: CALL, trust: 'assistant', source: { type: 'rule_write' }, namespace: 'notes', text: 'Words.' }))
    w.commit(update(result.id, { pinned: true, tags: ['x'] }))
    expect(w.state.items.get(result.id)).toMatchObject({ trust: 'assistant', pinned: true, tags: ['x'] })
  })

  it('checks the revision the caller saw: a stale one is refused and says which is current', () => {
    const { w, id } = made()
    w.commit(update(id, { text: 'Second.' }))
    let error
    try {
      prepare(w.state, update(id, { text: 'Third.' }, { expectedRev: 1 }), w.ctx)
    } catch (e) {
      error = e
    }
    expect(error).toMatchObject({ code: 'stale_revision', details: { currentRev: 2 } })
    expect(() => prepare(w.state, update(id, { text: 'Third.' }, { expectedRev: 2 }), w.ctx)).not.toThrow()
  })

  it('an assistant may change only the text of its own notes in a namespace that allows it, and must say which revision it saw', () => {
    const w = world()
    const own = w.commit(create({ actor: CALL, trust: 'assistant', source: { type: 'rule_write' }, namespace: 'notes', text: 'My note.' })).result
    const users = w.commit(create({ namespace: 'notes', text: 'A note by the user.' })).result
    const asCall = (id, patch) => ({ op: 'item.update', actor: CALL, env: 'real', id, patch, expectedRev: 1 })
    expect(() => prepare(w.state, asCall(own.id, { text: 'My better note.' }), w.ctx)).not.toThrow()
    expect(codeOf(() => prepare(w.state, { op: 'item.update', actor: CALL, env: 'real', id: own.id, patch: { text: 'x' } }, w.ctx))).toBe('invalid_patch') // no revision given
    expect(codeOf(() => prepare(w.state, asCall(own.id, { pinned: true }), w.ctx))).toBe('not_allowed') // only the text
    expect(codeOf(() => prepare(w.state, asCall(users.id, { text: 'x' }), w.ctx))).toBe('trust_denied') // not the user's words
    w.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'notes', assistantWritable: false } })
    expect(codeOf(() => prepare(w.state, asCall(own.id, { text: 'x' }), w.ctx))).toBe('trust_denied') // the user closed the namespace
  })

  it.each([
    ['nothing to change', {}, 'invalid_patch'],
    ['a field it does not know', { trust: 'user' }, 'invalid_patch'],
    ['a patch that is not an object', 'text', 'invalid_patch'],
    ['the same text', { text: 'I prefer short answers.' }, 'no_change'],
    ['the same pin', { pinned: false }, 'no_change'],
    ['empty text', { text: '  ' }, 'empty'],
    ['a credential', { text: 'token is abcdef123456' }, 'secret_shaped'],
    ['an expiry in the past', { validUntil: T0 - 5 }, 'invalid_field'],
  ])('refuses a patch with %s', (_what, patch, code) => {
    const { w, id } = made()
    expect(codeOf(() => prepare(w.state, update(id, patch), w.ctx))).toBe(code)
  })

  it('clears an expiry with null', () => {
    const { w, id } = made({ validUntil: T0 + DAY })
    w.commit(update(id, { validUntil: null }))
    expect(w.state.items.get(id).validUntil).toBeNull()
  })

  it('refuses words another item in the namespace already has', () => {
    const w = world()
    const a = w.commit(create({ text: 'First.' })).result
    w.commit(create({ text: 'Second.' }))
    expect(codeOf(() => prepare(w.state, update(a.id, { text: 'second.' }), w.ctx))).toBe('duplicate')
  })

  it('an item that is deleted cannot be edited, and an item of the other environment does not exist', () => {
    const { w, id } = made()
    expect(codeOf(() => prepare(w.state, update(id, { text: 'x' }, { env: 'dummy' }), w.ctx))).toBe('not_found')
    w.commit({ op: 'item.delete', actor: USER, env: 'real', id })
    expect(codeOf(() => prepare(w.state, update(id, { text: 'x' }), w.ctx))).toBe('not_active')
    expect(codeOf(() => prepare(w.state, update('m-unknown', { text: 'x' }), w.ctx))).toBe('not_found')
  })
})

describe('deleting, restoring and purging', () => {
  const made = () => {
    const w = world()
    const { result } = w.commit(create())
    return { w, id: result.id }
  }

  it('deleting is a tombstone: the item is kept, marked deleted with the time, and its revision moves on', () => {
    const { w, id } = made()
    w.tick(5000)
    const { result } = w.commit({ op: 'item.delete', actor: USER, env: 'real', id })
    expect(result).toEqual({ id, rev: 2 })
    expect(w.state.items.get(id)).toMatchObject({ status: 'deleted', rev: 2, deletedAt: T0 + 5000, text: 'I prefer short answers.' })
    expect(codeOf(() => prepare(w.state, { op: 'item.delete', actor: USER, env: 'real', id }, w.ctx))).toBe('not_active')
  })

  it('an undo brings the item back, and only a deleted item can be undone', () => {
    const { w, id } = made()
    expect(codeOf(() => prepare(w.state, { op: 'item.undelete', actor: USER, env: 'real', id }, w.ctx))).toBe('not_deleted')
    w.commit({ op: 'item.delete', actor: USER, env: 'real', id })
    const { result } = w.commit({ op: 'item.undelete', actor: USER, env: 'real', id })
    expect(result).toEqual({ id, rev: 3 })
    expect(w.state.items.get(id)).toMatchObject({ status: 'active', deletedAt: null })
  })

  it('only the user restores; an assistant may delete only its own notes; nobody deletes across environments', () => {
    const { w, id } = made()
    expect(codeOf(() => prepare(w.state, { op: 'item.delete', actor: CALL, env: 'real', id, expectedRev: 1 }, w.ctx))).toBe('trust_denied')
    const own = w.commit(create({ actor: CALL, trust: 'assistant', source: { type: 'rule_write' }, namespace: 'notes', text: 'Mine.' })).result
    expect(() => prepare(w.state, { op: 'item.delete', actor: CALL, env: 'real', id: own.id, expectedRev: 1 }, w.ctx)).not.toThrow()
    w.commit({ op: 'item.delete', actor: USER, env: 'real', id })
    expect(codeOf(() => prepare(w.state, { op: 'item.undelete', actor: CALL, env: 'real', id }, w.ctx))).toBe('not_allowed')
    expect(codeOf(() => prepare(w.state, { op: 'item.delete', actor: USER, env: 'dummy', id: own.id }, w.ctx))).toBe('not_found')
  })

  it('a stale revision cannot delete', () => {
    const { w, id } = made()
    w.commit({ op: 'item.update', actor: USER, env: 'real', id, patch: { text: 'Changed.' } })
    expect(codeOf(() => prepare(w.state, { op: 'item.delete', actor: USER, env: 'real', id, expectedRev: 1 }, w.ctx))).toBe('stale_revision')
  })

  it('a purge is asked for as a compaction of the journal, allowed for the user or the system only, and it removes the item from the state', () => {
    const { w, id } = made()
    const out = prepare(w.state, { op: 'item.purge', actor: USER, env: 'real', id }, w.ctx)
    expect(out.compaction).toEqual({ itemIds: [id] })
    expect(out.draft).toMatchObject({ op: 'item.purge', id, env: 'real' })
    expect(prepare(w.state, { op: 'item.purge', actor: SYSTEM, env: 'real', id }, w.ctx).compaction).toEqual({ itemIds: [id] })
    expect(codeOf(() => prepare(w.state, { op: 'item.purge', actor: CALL, env: 'real', id }, w.ctx))).toBe('not_allowed')
    expect(codeOf(() => prepare(w.state, { op: 'item.purge', actor: USER, env: 'dummy', id }, w.ctx))).toBe('not_found')
    applyEntry(w.state, { v: 1, seq: 99, prev: 'p', hash: 'h', ...out.draft })
    expect(w.state.items.has(id)).toBe(false)
  })
})

describe('proposals: what a model may ask for', () => {
  it('a remember proposal waits, pending, with an expiry two weeks away and the provenance it came with', () => {
    const w = world()
    const { draft, result } = w.commit(propose())
    expect(result).toEqual({ id: result.id, expiresAt: T0 + 14 * DAY })
    expect(result.id).toMatch(/^p-/)
    expect(draft).toMatchObject({ op: 'proposal.create', env: 'real', id: result.id, actor: SYSTEM })
    expect(w.state.proposals.get(result.id)).toEqual({ id: result.id, env: 'real', kind: 'remember', payload: { namespace: 'general', kind: 'fact', text: 'My sister is Sofie.' }, source: { type: 'model_proposal', runId: 'run-7', callId: 'call-3' }, taint: { external: false }, status: 'pending', createdAt: T0, expiresAt: T0 + 14 * DAY, decidedAt: null, resultId: null, edited: false })
    expect(w.state.items.size).toBe(0) // nothing was remembered
  })

  it('the user never proposes (they write directly); a call or the system does', () => {
    const w = world()
    expect(codeOf(() => prepare(w.state, propose({ actor: USER }), w.ctx))).toBe('not_allowed')
    expect(() => prepare(w.state, propose({ actor: CALL }), w.ctx)).not.toThrow()
  })

  it.each([
    ['a namespace that does not exist', { payload: { namespace: 'nope', kind: 'fact', text: 'x' } }, 'unknown_namespace'],
    ['a credential', { payload: { namespace: 'general', kind: 'fact', text: 'the password is hunter2!' } }, 'secret_shaped'],
    ['an unknown kind', { payload: { namespace: 'general', kind: 'wish', text: 'x' } }, 'invalid_kind'],
    ['a field it does not know', { payload: { namespace: 'general', kind: 'fact', text: 'x', trust: 'user' } }, 'invalid_payload'],
    ['an unknown proposal kind', { kind: 'wipe' }, 'invalid_payload'],
    ['no payload', { payload: undefined }, 'invalid_payload'],
    ['a source that is not a model proposal', { source: { type: 'user_command' } }, 'invalid_source'],
  ])('refuses a proposal with %s', (_what, over, code) => {
    const w = world()
    expect(codeOf(() => prepare(w.state, propose(over), w.ctx))).toBe(code)
    expect(w.state.proposals.size).toBe(0)
  })

  it('an update or forget proposal names an item and the revision the model saw, and is refused when that is out of date', () => {
    const w = world()
    const { result } = w.commit(create())
    const update = (over = {}) => propose({ kind: 'update', payload: { namespace: 'general', id: result.id, rev: 1, text: 'A new sentence.', ...over } })
    const forget = (over = {}) => propose({ kind: 'forget', payload: { namespace: 'general', id: result.id, rev: 1, ...over } })
    expect(() => prepare(w.state, update(), w.ctx)).not.toThrow()
    expect(() => prepare(w.state, forget(), w.ctx)).not.toThrow()
    expect(codeOf(() => prepare(w.state, update({ rev: 7 }), w.ctx))).toBe('stale_revision')
    expect(codeOf(() => prepare(w.state, update({ id: 'm-unknown' }), w.ctx))).toBe('not_found')
    expect(codeOf(() => prepare(w.state, update({ namespace: 'notes' }), w.ctx))).toBe('not_found') // the item is not in that namespace
    expect(codeOf(() => prepare(w.state, update({ text: 'I prefer short answers.' }), w.ctx))).toBe('no_change')
  })

  it('caps how much a model can queue: per run, per environment, and no duplicates', () => {
    const w = world({ limits: { pendingProposals: 3, proposalsPerRun: 2 } })
    const from = (runId, text) => propose({ source: { type: 'model_proposal', runId }, payload: { namespace: 'general', kind: 'fact', text } })
    const first = w.commit(from('run-1', 'One.')).result
    w.commit(from('run-1', 'Two.'))
    expect(codeOf(() => w.commit(from('run-1', 'Three.')))).toBe('run_limit')
    w.commit(from('run-2', 'Four.'))
    expect(codeOf(() => w.commit(from('run-3', 'Five.')))).toBe('queue_full') // three are waiting
    expect(() => w.commit({ ...from('run-3', 'Five.'), env: 'dummy' })).not.toThrow() // the dummy queue is separate
    let error
    try {
      w.commit(from('run-9', 'one.')) // the same words as a waiting proposal
    } catch (e) {
      error = e
    }
    expect(error.code === 'duplicate' || error.code === 'queue_full').toBe(true)
    w.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: first.id })
    expect(() => w.commit(from('run-9', 'One.'))).not.toThrow() // once answered, it can be asked again
  })

  it('a waiting duplicate is named', () => {
    const w = world()
    const first = w.commit(propose()).result
    let error
    try {
      w.commit(propose({ source: { type: 'model_proposal', runId: 'run-8' } }))
    } catch (e) {
      error = e
    }
    expect(error).toMatchObject({ code: 'duplicate', details: { existingId: first.id } })
  })
})

describe('answering proposals: only the user, and only what they saw', () => {
  const answer = (w, id, over = {}) => ({ op: 'proposal.accept', actor: USER, env: 'real', id, ...over })

  it('accepting a remember proposal creates the item in one step, as approved by the user, and closes the proposal', () => {
    const w = world()
    const proposal = w.commit(propose()).result
    w.tick(2000)
    const { draft, result } = w.commit(answer(w, proposal.id))
    expect(result).toEqual({ proposalId: proposal.id, itemId: result.itemId, rev: 1, edited: false })
    expect(draft).toMatchObject({ op: 'proposal.accept', id: proposal.id, actor: USER, env: 'real', data: { itemId: result.itemId, edited: false, effect: { op: 'item.create' } } })
    expect(w.state.items.get(result.itemId)).toEqual({ id: result.itemId, env: 'real', namespace: 'general', kind: 'fact', text: 'My sister is Sofie.', tags: [], status: 'active', rev: 1, trust: 'user_approved', source: { type: 'model_proposal', proposalId: proposal.id, runId: 'run-7', callId: 'call-3', edited: false }, pinned: false, validUntil: null, createdAt: T0 + 2000, updatedAt: T0 + 2000, deletedAt: null })
    expect(w.state.proposals.get(proposal.id)).toMatchObject({ status: 'accepted', decidedAt: T0 + 2000, resultId: result.itemId, edited: false })
  })

  it('accepting with the user\'s own edit stores the edit, as the user\'s words', () => {
    const w = world()
    const proposal = w.commit(propose()).result
    const { result } = w.commit(answer(w, proposal.id, { editedText: 'My sister Sofie lives in Aarhus.' }))
    expect(result.edited).toBe(true)
    expect(w.state.items.get(result.itemId)).toMatchObject({ text: 'My sister Sofie lives in Aarhus.', trust: 'user', source: { type: 'model_proposal', edited: true } })
  })

  it('accepting an update proposal changes the item, as approved; a forget proposal deletes it (with the undo)', () => {
    const w = world()
    const item = w.commit(create({ text: 'Old words.' })).result
    const update = w.commit(propose({ kind: 'update', payload: { namespace: 'general', id: item.id, rev: 1, text: 'New words.' } })).result
    w.commit(answer(w, update.id))
    expect(w.state.items.get(item.id)).toMatchObject({ text: 'New words.', rev: 2, trust: 'user_approved' })
    const forget = w.commit(propose({ kind: 'forget', payload: { namespace: 'general', id: item.id, rev: 2 } })).result
    w.commit(answer(w, forget.id))
    expect(w.state.items.get(item.id)).toMatchObject({ status: 'deleted', rev: 3 })
  })

  it('a proposal is answered against the state of NOW: an item changed since it was asked is refused and the proposal stays open', () => {
    const w = world()
    const item = w.commit(create({ text: 'Old words.' })).result
    const update = w.commit(propose({ kind: 'update', payload: { namespace: 'general', id: item.id, rev: 1, text: 'Proposed.' } })).result
    w.commit({ op: 'item.update', actor: USER, env: 'real', id: item.id, patch: { text: 'Edited by hand.' } })
    expect(codeOf(() => w.commit(answer(w, update.id)))).toBe('stale_revision')
    expect(w.state.proposals.get(update.id).status).toBe('pending')
    expect(w.state.items.get(item.id).text).toBe('Edited by hand.')
  })

  it('words that were saved in the meantime are a duplicate, and the proposal stays open', () => {
    const w = world()
    const proposal = w.commit(propose()).result
    w.commit(create({ text: 'my sister is sofie.' }))
    expect(codeOf(() => w.commit(answer(w, proposal.id)))).toBe('duplicate')
    expect(w.state.proposals.get(proposal.id).status).toBe('pending')
  })

  it('only the user answers, in the environment the proposal belongs to, and only a pending one that has not expired', () => {
    const w = world()
    const proposal = w.commit(propose()).result
    for (const actor of [CALL, SYSTEM]) expect(codeOf(() => prepare(w.state, answer(w, proposal.id, { actor }), w.ctx))).toBe('not_allowed')
    expect(codeOf(() => prepare(w.state, answer(w, proposal.id, { env: 'dummy' }), w.ctx))).toBe('not_found')
    expect(codeOf(() => prepare(w.state, answer(w, 'p-unknown'), w.ctx))).toBe('not_found')
    w.tick(14 * DAY)
    expect(codeOf(() => prepare(w.state, answer(w, proposal.id), w.ctx))).toBe('expired')
    w.tick(-14 * DAY)
    w.commit(answer(w, proposal.id))
    expect(codeOf(() => prepare(w.state, answer(w, proposal.id), w.ctx))).toBe('not_pending')
  })

  it('an edit is only for words: not for a forget proposal, and it is held to the same rules as any text', () => {
    const w = world()
    const item = w.commit(create()).result
    const forget = w.commit(propose({ kind: 'forget', payload: { namespace: 'general', id: item.id, rev: 1 } })).result
    const remember = w.commit(propose()).result
    expect(codeOf(() => prepare(w.state, answer(w, forget.id, { editedText: 'x' }), w.ctx))).toBe('invalid_edit')
    expect(codeOf(() => prepare(w.state, answer(w, remember.id, { editedText: 'my password is hunter2!' }), w.ctx))).toBe('secret_shaped')
    expect(codeOf(() => prepare(w.state, answer(w, remember.id, { editedText: '  ' }), w.ctx))).toBe('empty')
  })

  it('rejecting closes a proposal for good (the user only); expiring is the system\'s job and only once the time has come', () => {
    const w = world()
    const a = w.commit(propose()).result
    const b = w.commit(propose({ payload: { namespace: 'general', kind: 'fact', text: 'Another.' } })).result
    expect(codeOf(() => prepare(w.state, { op: 'proposal.reject', actor: SYSTEM, env: 'real', id: a.id }, w.ctx))).toBe('not_allowed')
    w.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: a.id })
    expect(w.state.proposals.get(a.id)).toMatchObject({ status: 'rejected', decidedAt: T0 })
    expect(codeOf(() => prepare(w.state, { op: 'proposal.reject', actor: USER, env: 'real', id: a.id }, w.ctx))).toBe('not_pending')
    expect(codeOf(() => prepare(w.state, { op: 'proposal.expire', actor: SYSTEM, env: 'real', id: b.id }, w.ctx))).toBe('not_expired')
    expect(codeOf(() => prepare(w.state, { op: 'proposal.expire', actor: USER, env: 'real', id: b.id }, w.ctx))).toBe('not_allowed')
    w.tick(14 * DAY)
    w.commit({ op: 'proposal.expire', actor: SYSTEM, env: 'real', id: b.id })
    expect(w.state.proposals.get(b.id).status).toBe('expired')
  })
})

describe('folding a journal back into the state', () => {
  // A whole session, then the same state rebuilt from its entries alone.
  function session() {
    const w = world()
    const a = w.commit(create({ text: 'First.' })).result
    w.tick()
    w.commit({ op: 'item.update', actor: USER, env: 'real', id: a.id, patch: { text: 'First, edited.', tags: ['x'] } })
    const b = w.commit(create({ text: 'Second.' })).result
    w.commit({ op: 'item.delete', actor: USER, env: 'real', id: b.id })
    const p = w.commit(propose()).result
    w.commit({ op: 'proposal.accept', actor: USER, env: 'real', id: p.id })
    const q = w.commit(propose({ payload: { namespace: 'general', kind: 'fact', text: 'Rejected words.' } })).result
    w.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: q.id })
    w.commit(create({ env: 'dummy', text: 'A dummy item.' }))
    return w
  }

  it('gives exactly the state that was built live', () => {
    const w = session()
    const fresh = emptyState()
    for (const entry of w.entries) applyEntry(fresh, entry)
    expect(plain(fresh)).toEqual(plain(w.state))
  })

  const base = { v: 1, seq: 1, prev: 'p', hash: 'h', at: T0, env: 'real', actor: USER }
  const seeded = () => {
    const w = world()
    const { result } = w.commit(create())
    return { state: cloneState(w.state), id: result.id }
  }

  it.each([
    ['updating an item that does not exist', (s) => ({ ...base, op: 'item.update', id: 'm-none', rev: 2, data: { text: 'x' } })],
    ['an update that skips a revision', (s, id) => ({ ...base, op: 'item.update', id, rev: 5, data: { text: 'x' } })],
    ['creating an id that already exists', (s, id) => ({ ...base, op: 'item.create', id, rev: 1, data: { env: 'real', namespace: 'general', kind: 'fact', text: 'x', tags: [], trust: 'user', source: { type: 'user_command' }, pinned: false, validUntil: null } })],
    ['creating in a namespace that does not exist', () => ({ ...base, op: 'item.create', id: 'm-new', rev: 1, data: { env: 'real', namespace: 'nope', kind: 'fact', text: 'x', tags: [], trust: 'user', source: { type: 'user_command' }, pinned: false, validUntil: null } })],
    ['an entry whose environment disagrees with its data', () => ({ ...base, env: 'dummy', op: 'item.create', id: 'm-new', rev: 1, data: { env: 'real', namespace: 'general', kind: 'fact', text: 'x', tags: [], trust: 'user', source: { type: 'user_command' }, pinned: false, validUntil: null } })],
    ['deleting an item twice', (s, id) => ({ ...base, op: 'item.delete', id, rev: 2 })],
    ['restoring an item that is not deleted', (s, id) => ({ ...base, op: 'item.undelete', id, rev: 2 })],
    ['answering a proposal that does not exist', () => ({ ...base, op: 'proposal.accept', id: 'p-none', data: { itemId: 'm-x', edited: false, effect: { op: 'item.delete', id: 'm-x', rev: 2 } } })],
    ['an operation nobody knows', () => ({ ...base, op: 'item.explode', id: 'm-none' })],
  ])('refuses %s', (_what, build) => {
    const { state, id } = seeded()
    const entry = build(state, id)
    if (entry.op === 'item.delete') applyEntry(state, entry) // the first delete is fine; the second one is the tampered one
    expect(() => applyEntry(state, entry)).toThrow(JournalError)
  })

  it('ignores an entry that was redacted (its content is gone) and a purge of an item that is already gone', () => {
    const { state } = seeded()
    const before = plain(state)
    applyEntry(state, { ...base, op: 'item.update', id: 'm-purged', rev: 2, redacted: true })
    applyEntry(state, { ...base, op: 'item.purge', id: 'm-purged' })
    expect(plain(state)).toEqual(before)
  })
})

describe('purging leaves no trace of the words', () => {
  const secret = 'The safe combination reminder'

  function history() {
    const w = world()
    const made = w.commit(propose({ payload: { namespace: 'general', kind: 'fact', text: secret } })).result
    const item = { id: w.commit({ op: 'proposal.accept', actor: USER, env: 'real', id: made.id }).result.itemId }
    w.commit({ op: 'item.update', actor: USER, env: 'real', id: item.id, patch: { text: `${secret}, revised` } })
    const other = w.commit(propose({ payload: { namespace: 'general', kind: 'fact', text: 'Item B words.' }, source: { type: 'model_proposal', runId: 'run-b' } })).result
    const created = w.commit({ op: 'proposal.accept', actor: USER, env: 'real', id: other.id }).result.itemId
    const about = w.commit(propose({ kind: 'update', payload: { namespace: 'general', id: item.id, rev: 2, text: `${secret} (proposed change)` }, source: { type: 'model_proposal', runId: 'run-2' } })).result
    w.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: about.id })
    const sameWords = w.commit(propose({ payload: { namespace: 'notes', kind: 'note', text: `${secret}, revised` }, source: { type: 'model_proposal', runId: 'run-3' } })).result
    w.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: sameWords.id })
    const unrelated = w.commit(create({ text: 'Something else entirely.' })).result
    w.commit({ op: 'item.delete', actor: USER, env: 'real', id: item.id })
    return { w, item, created, unrelated }
  }

  it('finds the proposals that carry words of an item: the ones that made or changed it, and the ones with the same words', () => {
    const { w, item, created } = history()
    const found = proposalsAbout(w.entries, item.id)
    expect(found.size).toBe(3)
    expect(proposalsAbout(w.entries, created).size).toBe(1) // the accepted proposal that created the second item
    expect(proposalsAbout(w.entries, 'm-none').size).toBe(0)
  })

  it('redaction removes every word of the purged item from the whole journal, and keeps who did what and when', () => {
    const { w, item, unrelated } = history()
    const redacted = redactEntries(w.entries, { itemIds: [item.id], proposalIds: [...proposalsAbout(w.entries, item.id)] })
    expect(redacted).toHaveLength(w.entries.length)
    expect(JSON.stringify(redacted)).not.toContain(secret)
    for (const entry of redacted) expect(entry).toHaveProperty('seq')
    const gone = redacted.filter((e) => e.redacted)
    expect(gone.length).toBeGreaterThanOrEqual(6)
    for (const e of gone) expect(e).toMatchObject({ env: 'real', actor: expect.any(Object), op: expect.any(String) })
    expect(JSON.stringify(redacted)).toContain('Something else entirely.') // the unrelated item is untouched
    const fresh = emptyState()
    for (const entry of [...redacted, { v: 1, seq: 99, prev: 'p', hash: 'h', at: T0, env: 'real', actor: USER, op: 'item.purge', id: item.id }]) applyEntry(fresh, entry)
    expect(fresh.items.has(item.id)).toBe(false)
    expect(fresh.items.get(unrelated.id).text).toBe('Something else entirely.')
    expect(JSON.stringify(plain(fresh))).not.toContain(secret)
  })
})

describe('wiping an environment', () => {
  it('needs the user, and the environment typed back as confirmation', () => {
    const w = world()
    expect(prepare(w.state, { op: 'env.wipe', actor: USER, env: 'dummy', confirm: 'dummy' }, w.ctx).compaction).toEqual({ wipeEnv: 'dummy' })
    expect(codeOf(() => prepare(w.state, { op: 'env.wipe', actor: USER, env: 'dummy' }, w.ctx))).toBe('confirmation_required')
    expect(codeOf(() => prepare(w.state, { op: 'env.wipe', actor: USER, env: 'dummy', confirm: 'real' }, w.ctx))).toBe('confirmation_required')
    expect(codeOf(() => prepare(w.state, { op: 'env.wipe', actor: CALL, env: 'dummy', confirm: 'dummy' }, w.ctx))).toBe('not_allowed')
    expect(codeOf(() => prepare(w.state, { op: 'env.wipe', actor: USER, env: 'nope', confirm: 'nope' }, w.ctx))).toBe('invalid_env')
  })

  it('removes that environment and nothing of the other', () => {
    const w = world()
    w.commit(create({ env: 'dummy', text: 'Dummy words.' }))
    w.commit(propose({ env: 'dummy', payload: { namespace: 'general', kind: 'fact', text: 'Dummy proposal.' } }))
    const keep = w.commit(create({ text: 'Real words.' })).result
    applyEntry(w.state, { v: 1, seq: 50, prev: 'p', hash: 'h', at: T0, env: 'dummy', actor: USER, op: 'env.wipe', data: { env: 'dummy' } })
    expect([...w.state.items.values()].map((i) => i.env)).toEqual(['real'])
    expect([...w.state.namespaces.values()].map((n) => n.env).sort()).toEqual(['real', 'real'])
    expect(w.state.proposals.size).toBe(0)
    expect(w.state.items.get(keep.id).text).toBe('Real words.')
  })
})

describe('purity', () => {
  it('prepare never touches the state it is given', () => {
    const w = world()
    const { result } = w.commit(create())
    const before = plain(w.state)
    prepare(w.state, { op: 'item.update', actor: USER, env: 'real', id: result.id, patch: { text: 'Changed.' } }, w.ctx)
    prepare(w.state, propose(), w.ctx)
    expect(plain(w.state)).toEqual(before)
  })

  it('a clone is independent of the state it came from', () => {
    const w = world()
    const { result } = w.commit(create())
    const copy = cloneState(w.state)
    copy.items.get(result.id).text = 'Changed in the copy.'
    copy.namespaces.delete('real/general')
    expect(w.state.items.get(result.id).text).toBe('I prefer short answers.')
    expect(w.state.namespaces.has('real/general')).toBe(true)
  })
})
