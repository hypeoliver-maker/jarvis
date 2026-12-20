import { describe, expect, it } from 'vitest'
import { createMemoryRecords } from '../platform/records.js'
import { flakyRecords } from '../testing/fakeRecords.js'
import { createIds } from './ids.js'
import { encodeEntry, GENESIS, replay } from './journal.js'
import { MemoryError } from './schema.js'
import { openMemoryStore } from './store.js'

// The store keeps the journal on a line store and the state in memory. Everything here runs against a REAL line store (in memory), and the
// failures are real failures thrown by a wrapper around it - no mocked store.

const USER = { type: 'user' }
const SYSTEM = { type: 'system', reason: 'test' }
const T0 = 1_000_000
const DAY = 24 * 60 * 60 * 1000
const COLLECTION = 'memory'

function setup({ limits } = {}) {
  let clock = T0
  let n = 0
  const lines = flakyRecords(createMemoryRecords())
  const make = () => createIds({ now: () => clock, random: () => ((n++ * 7919) % 1679616) / 1679616 })
  return {
    lines,
    tick: (ms = 1000) => void (clock += ms),
    open: () => openMemoryStore({ lines, now: () => clock, ids: make(), limits }),
    raw: () => lines.readAll(COLLECTION),
  }
}

const ns = (env, id, extra = {}) => ({ op: 'ns.set', actor: USER, spec: { env, id, ...extra } })
const item = (text, over = {}) => ({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'fact', text, trust: 'user', source: { type: 'user_command' }, ...over })
const propose = (text, over = {}) => ({ op: 'proposal.create', actor: SYSTEM, env: 'real', kind: 'remember', payload: { namespace: 'general', kind: 'fact', text }, source: { type: 'model_proposal', runId: 'run-1' }, ...over })
const codeOf = (promise) => promise.then(() => null, (e) => (e instanceof MemoryError ? e.code : `not a MemoryError: ${e?.message}`))

async function seeded() {
  const s = setup()
  const store = await s.open()
  await store.commit(ns('real', 'general'))
  await store.commit(ns('dummy', 'general'))
  return { ...s, store }
}

describe('opening', () => {
  it('an empty line store is an empty, healthy memory', async () => {
    const store = await setup().open()
    expect(store.integrity()).toMatchObject({ ok: true, issues: [], entries: 0 })
    expect(store.items({ env: 'real' })).toEqual([])
    expect(store.namespaces('real')).toEqual([])
  })

  it('an unreadable line store fails to open, with a MemoryError', async () => {
    const s = setup()
    s.lines.failing.readAll = true
    expect(await codeOf(s.open())).toBe('store_unavailable')
  })
})

describe('writing', () => {
  it('a change is one line in the journal AND in the state, and the journal verifies', async () => {
    const { store, raw } = await seeded()
    const { id } = await store.commit(item('I prefer short answers.'))
    expect(store.item('real', id)).toMatchObject({ text: 'I prefer short answers.', rev: 1, status: 'active' })
    const result = replay(await raw())
    expect(result.quarantined).toEqual([])
    expect(result.entries.map((e) => e.op)).toEqual(['ns.set', 'ns.set', 'item.create'])
    expect(result.head.seq).toBe(3)
  })

  it('a restart rebuilds exactly the state that was there (namespaces, items, edits, deletions and proposals)', async () => {
    const s = await seeded()
    const a = await s.store.commit(item('First.'))
    s.tick()
    await s.store.commit({ op: 'item.update', actor: USER, env: 'real', id: a.id, patch: { text: 'First, edited.' } })
    const b = await s.store.commit(item('Second.'))
    await s.store.commit({ op: 'item.delete', actor: USER, env: 'real', id: b.id })
    const p = await s.store.commit(propose('Proposed words.'))
    const q = await s.store.commit(propose('Another proposal.', { source: { type: 'model_proposal', runId: 'run-2' } }))
    await s.store.commit({ op: 'proposal.accept', actor: USER, env: 'real', id: p.id })
    await s.store.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: q.id })
    const reopened = await s.open()
    for (const env of ['real', 'dummy']) {
      expect(reopened.items({ env })).toEqual(s.store.items({ env }))
      expect(reopened.namespaces(env)).toEqual(s.store.namespaces(env))
      expect(reopened.proposals({ env })).toEqual(s.store.proposals({ env }))
    }
    expect(reopened.integrity().entries).toBe(s.store.integrity().entries)
  })

  it('the journal comes FIRST: when the disk refuses, nothing changed - not the state, not the journal - and the next write works with no gap in the numbering', async () => {
    const { store, lines, raw } = await seeded()
    const before = await raw()
    lines.failing.append = true
    expect(await codeOf(store.commit(item('Lost.')))).toBe('store_unavailable')
    expect(store.items({ env: 'real' })).toEqual([])
    expect(await raw()).toEqual(before)
    lines.failing.append = false
    await store.commit(item('Kept.'))
    const result = replay(await raw())
    expect(result.quarantined).toEqual([])
    expect(result.head.seq).toBe(3)
  })

  it('a refused command writes nothing at all', async () => {
    const { store, lines } = await seeded()
    const appends = lines.calls.append
    expect(await codeOf(store.commit(item('my password is hunter2!')))).toBe('secret_shaped')
    expect(await codeOf(store.commit(item('x', { env: 'staging' })))).toBe('invalid_env')
    expect(lines.calls.append).toBe(appends)
  })

  it('writes made at the same moment are serialised: twenty at once all land, numbered without a gap', async () => {
    const { store, raw } = await seeded()
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.commit(item(`Item number ${i}.`))))
    expect(store.items({ env: 'real' })).toHaveLength(20)
    const result = replay(await raw())
    expect(result.quarantined).toEqual([])
    expect(result.head.seq).toBe(22)
  })

  it('an id that is already taken is not used: the next one is', async () => {
    const s = setup()
    const queue = ['m-taken', 'm-taken', 'm-free']
    const store = await openMemoryStore({ lines: s.lines, now: () => T0, ids: { item: () => queue.shift(), proposal: () => 'p-x' } })
    await store.commit(ns('real', 'general'))
    expect((await store.commit(item('One.'))).id).toBe('m-taken')
    expect((await store.commit(item('Two.'))).id).toBe('m-free')
  })
})

describe('reading', () => {
  it('hands out records that cannot be changed from outside (they are the memory itself)', async () => {
    const { store } = await seeded()
    const { id } = await store.commit(item('Words.'))
    const record = store.item('real', id)
    expect(() => {
      record.text = 'tampered'
    }).toThrow(TypeError)
    expect(() => {
      record.tags.push('x')
    }).toThrow(TypeError)
    expect(store.item('real', id).text).toBe('Words.')
  })

  it('never shows one environment to the other', async () => {
    const { store } = await seeded()
    const real = await store.commit(item('A real item.'))
    const dummy = await store.commit(item('A dummy item.', { env: 'dummy' }))
    expect(store.items({ env: 'real' }).map((i) => i.id)).toEqual([real.id])
    expect(store.items({ env: 'dummy' }).map((i) => i.id)).toEqual([dummy.id])
    expect(store.item('dummy', real.id)).toBeNull()
    expect(store.item('real', dummy.id)).toBeNull()
    expect(store.history('dummy', real.id)).toEqual([])
  })

  it('filters by namespace and status', async () => {
    const { store } = await seeded()
    await store.commit(ns('real', 'notes'))
    const a = await store.commit(item('In general.'))
    await store.commit(item('In notes.', { namespace: 'notes' }))
    await store.commit({ op: 'item.delete', actor: USER, env: 'real', id: a.id })
    expect(store.items({ env: 'real', namespace: 'notes' }).map((i) => i.text)).toEqual(['In notes.'])
    expect(store.items({ env: 'real', status: 'deleted' }).map((i) => i.text)).toEqual(['In general.'])
    expect(store.items({ env: 'real', status: 'active' }).map((i) => i.text)).toEqual(['In notes.'])
  })

  it('needs an environment for every question (there is no default)', async () => {
    const { store } = await seeded()
    expect(() => store.items({})).toThrow(MemoryError)
    expect(() => store.namespaces(undefined)).toThrow(MemoryError)
    expect(() => store.item('everywhere', 'm-x')).toThrow(MemoryError)
  })

  it('history lists what was done to an item, by whom and when, with the words of each version', async () => {
    const s = await seeded()
    const { id } = await s.store.commit(item('Version one.', { cause: 'typed_command' }))
    s.tick(5000)
    await s.store.commit({ op: 'item.update', actor: USER, env: 'real', id, patch: { text: 'Version two.' } })
    s.tick(5000)
    await s.store.commit({ op: 'item.delete', actor: USER, env: 'real', id })
    expect(s.store.history('real', id)).toEqual([
      { seq: 3, at: T0, actor: USER, cause: 'typed_command', op: 'item.create', rev: 1, text: 'Version one.' },
      { seq: 4, at: T0 + 5000, actor: USER, cause: 'item.update', op: 'item.update', rev: 2, text: 'Version two.' },
      { seq: 5, at: T0 + 10000, actor: USER, cause: 'item.delete', op: 'item.delete', rev: 3 },
    ])
  })
})

describe('a damaged journal', () => {
  async function withThree() {
    const s = await seeded()
    await s.store.commit(item('Alpha.'))
    await s.store.commit(item('Bravo.'))
    await s.store.commit(item('Charlie.'))
    return s
  }

  it('a hand-edited line is found; nothing from it onward is applied, and the memory becomes read-only until the user decides', async () => {
    const s = await withThree()
    const raw = await s.raw()
    raw[3] = raw[3].replace('Bravo.', 'Tampered.')
    await s.lines.rewrite(COLLECTION, raw)
    const store = await s.open()
    expect(store.integrity()).toMatchObject({ ok: false, issues: [{ index: 3, reason: 'hash_mismatch' }, { index: 4, reason: 'after_damage' }] })
    expect(store.items({ env: 'real' }).map((i) => i.text)).toEqual(['Alpha.']) // only what verified
    const appends = s.lines.calls.append
    expect(await codeOf(store.commit(item('Refused.')))).toBe('journal_damaged')
    expect(s.lines.calls.append).toBe(appends)
    expect(await s.raw()).toEqual(raw) // nothing was thrown away
  })

  it('a well-formed entry that cannot happen (an edit of an item that never existed) is quarantined too', async () => {
    const s = setup()
    const first = encodeEntry({ at: T0, env: 'real', actor: USER, cause: 't', op: 'ns.set', id: 'real/general', data: { env: 'real', id: 'general', label: 'general', egress: 'local-only', inject: 'retrieved', assistantWritable: false } }, { seq: 0, hash: GENESIS })
    const second = encodeEntry({ at: T0, env: 'real', actor: USER, cause: 't', op: 'item.update', id: 'm-none', rev: 2, data: { text: 'x' } }, first.head)
    await s.lines.rewrite(COLLECTION, [first.line, second.line])
    const store = await s.open()
    expect(store.integrity().issues).toEqual([{ index: 1, reason: 'invalid_operation' }])
    expect(store.namespaces('real')).toHaveLength(1)
  })

  it('discarding the damage rewrites the journal without it, records the repair, and the memory works again', async () => {
    const s = await withThree()
    const raw = await s.raw()
    raw[3] = raw[3].replace('Bravo.', 'Tampered.')
    await s.lines.rewrite(COLLECTION, raw)
    const store = await s.open()
    expect(await store.resolveQuarantine('discard')).toEqual({ mode: 'discard', kept: 0, dropped: 2 })
    expect(store.integrity().ok).toBe(true)
    const journal = await s.raw()
    expect(journal.join('\n')).not.toContain('Tampered.')
    expect(journal.join('\n')).not.toContain('Charlie.')
    expect(replay(journal).entries.at(-1)).toMatchObject({ op: 'journal.repair', data: { mode: 'discard', kept: 0, dropped: 2 } })
    await store.commit(item('Delta.'))
    expect(store.items({ env: 'real' }).map((i) => i.text)).toEqual(['Alpha.', 'Delta.'])
  })

  it('keeping the damage re-chains the later entries that still make sense, and drops the ones that do not', async () => {
    const s = await withThree()
    const raw = await s.raw()
    raw.splice(2, 1) // the line that created Alpha is gone: the chain breaks there
    await s.lines.rewrite(COLLECTION, raw)
    const store = await s.open()
    expect(store.integrity().issues[0]).toEqual({ index: 2, reason: 'seq_gap' })
    expect(await store.resolveQuarantine('keep')).toEqual({ mode: 'keep', kept: 2, dropped: 0 })
    expect(store.items({ env: 'real' }).map((i) => i.text)).toEqual(['Bravo.', 'Charlie.'])
    expect(store.integrity().ok).toBe(true)
    expect(replay(await s.raw()).quarantined).toEqual([])
  })

  it('there is nothing to resolve in a healthy memory', async () => {
    const { store } = await seeded()
    expect(await codeOf(store.resolveQuarantine('keep'))).toBe('journal_healthy')
  })

  it.each(['both', undefined, 'KEEP'])('only "keep" and "discard" are ways to resolve it (%j is not)', async (mode) => {
    const s = await withThree()
    const raw = await s.raw()
    raw[3] = 'not json'
    await s.lines.rewrite(COLLECTION, raw)
    expect(await codeOf((await s.open()).resolveQuarantine(mode))).toBe('invalid_mode')
  })
})

describe('permanent removal', () => {
  it('a purge rewrites the journal so that no trace of the words is left in the file, while everything else stays intact', async () => {
    const s = await seeded()
    const secret = await s.store.commit(item('The combination is in the blue folder.'))
    s.tick()
    await s.store.commit({ op: 'item.update', actor: USER, env: 'real', id: secret.id, patch: { text: 'The combination is in the red folder.' } })
    const other = await s.store.commit(item('An unrelated fact.'))
    await s.store.commit({ op: 'item.delete', actor: USER, env: 'real', id: secret.id })
    await s.store.commit({ op: 'item.purge', actor: USER, env: 'real', id: secret.id })
    const journal = await s.raw()
    expect(journal.join('\n')).not.toMatch(/combination|blue folder|red folder/)
    expect(journal.join('\n')).toContain('An unrelated fact.')
    expect(replay(journal).quarantined).toEqual([])
    expect(replay(journal).entries.at(-1)).toMatchObject({ op: 'item.purge', id: secret.id, actor: USER })
    expect(s.store.item('real', secret.id)).toBeNull()
    expect(s.store.item('real', other.id).text).toBe('An unrelated fact.')
    expect((await s.open()).items({ env: 'real' }).map((i) => i.text)).toEqual(['An unrelated fact.'])
  })

  it('a purge also removes the proposals that carried those words, and only those', async () => {
    const s = await seeded()
    const p = await s.store.commit(propose('My locker code is 4-8-15.'))
    const accepted = await s.store.commit({ op: 'proposal.accept', actor: USER, env: 'real', id: p.id })
    const unrelated = await s.store.commit(propose('Something harmless.', { source: { type: 'model_proposal', runId: 'run-2' } }))
    await s.store.commit({ op: 'item.purge', actor: USER, env: 'real', id: accepted.itemId })
    expect((await s.raw()).join('\n')).not.toContain('locker')
    expect(s.store.proposals({ env: 'real' }).map((x) => x.id)).toEqual([unrelated.id])
  })

  it('a purge that cannot be written changes nothing: the words are still there, in the journal and in the memory', async () => {
    const s = await seeded()
    const { id } = await s.store.commit(item('Still here.'))
    const before = await s.raw()
    s.lines.failing.rewrite = true
    expect(await codeOf(s.store.commit({ op: 'item.purge', actor: USER, env: 'real', id }))).toBe('store_unavailable')
    expect(await s.raw()).toEqual(before)
    expect(s.store.item('real', id).text).toBe('Still here.')
  })

  it('wiping an environment removes it completely and leaves the other one alone', async () => {
    const s = await seeded()
    await s.store.commit(item('Dummy words.', { env: 'dummy' }))
    await s.store.commit(propose('Dummy proposal.', { env: 'dummy' }))
    const keep = await s.store.commit(item('Real words.'))
    await s.store.commit({ op: 'env.wipe', actor: USER, env: 'dummy', confirm: 'dummy' })
    expect((await s.raw()).join('\n')).not.toContain('Dummy')
    expect(s.store.items({ env: 'dummy' })).toEqual([])
    expect(s.store.namespaces('dummy')).toEqual([])
    expect(s.store.proposals({ env: 'dummy' })).toEqual([])
    expect(s.store.item('real', keep.id).text).toBe('Real words.')
    expect(replay(await s.raw()).entries.at(-1)).toMatchObject({ op: 'env.wipe', env: 'dummy' })
    expect(await codeOf(s.store.commit({ op: 'env.wipe', actor: USER, env: 'real', confirm: 'nope' }))).toBe('confirmation_required')
  })
})

describe('housekeeping (sweep)', () => {
  // A timeline, each step worked out by hand. Everything is created at day 0 unless said otherwise. The undo window is 30 days, an unanswered
  // proposal expires after 14 days, and a proposal that was answered (or expired) is let go of 14 days after that.
  it('expires, purges and lets go of things exactly when their time is up, and does nothing before', async () => {
    const s = await seeded()
    const old = await s.store.commit(item('Deleted long ago.'))
    await s.store.commit({ op: 'item.delete', actor: USER, env: 'real', id: old.id }) // day 0: the undo window ends on day 30
    const rejected = await s.store.commit(propose('A rejected idea.'))
    await s.store.commit({ op: 'proposal.reject', actor: USER, env: 'real', id: rejected.id }) // answered on day 0: let go of on day 14
    const waiting = await s.store.commit(propose('Nobody answered.', { source: { type: 'model_proposal', runId: 'run-2' } })) // expires on day 14
    const kept = await s.store.commit(propose('Accepted and kept.', { source: { type: 'model_proposal', runId: 'run-3' } }))
    const keptItem = await s.store.commit({ op: 'proposal.accept', actor: USER, env: 'real', id: kept.id })

    s.tick(13 * DAY) // day 13: nothing is due
    expect(await s.store.sweep()).toEqual({ expired: 0, purged: 0, redacted: 0 })
    expect(s.store.proposals({ env: 'real', status: 'pending' }).map((x) => x.id)).toEqual([waiting.id])

    s.tick(7 * DAY) // day 20: the unanswered proposal ran out on day 14 (now decided today); the rejected one was answered 20 days ago
    expect(await s.store.sweep()).toEqual({ expired: 1, purged: 0, redacted: 1 })
    expect(s.store.proposals({ env: 'real' }).map((x) => [x.id, x.status])).toEqual([[waiting.id, 'expired'], [kept.id, 'accepted']])
    expect((await s.raw()).join('\n')).not.toContain('A rejected idea.')
    const recent = await s.store.commit(item('Deleted recently.'))
    await s.store.commit({ op: 'item.delete', actor: USER, env: 'real', id: recent.id }) // day 20: its window ends on day 50

    s.tick(11 * DAY) // day 31: the first tombstone is 31 days old, the second 11
    expect(await s.store.sweep()).toEqual({ expired: 0, purged: 1, redacted: 0 })
    expect(s.store.item('real', old.id)).toBeNull()
    expect(s.store.item('real', recent.id)).toMatchObject({ status: 'deleted' })
    expect((await s.raw()).join('\n')).not.toContain('Deleted long ago.')
    expect((await s.raw()).join('\n')).toContain('Deleted recently.')
    expect(s.store.item('real', keptItem.itemId).text).toBe('Accepted and kept.')

    s.tick(9 * DAY) // day 40: the expired proposal was decided on day 20, so it is 20 days old
    expect(await s.store.sweep()).toEqual({ expired: 0, purged: 0, redacted: 1 })
    expect(s.store.proposals({ env: 'real' }).map((x) => x.id)).toEqual([kept.id])
    expect((await s.raw()).join('\n')).not.toContain('Nobody answered.')
    expect(replay(await s.raw()).quarantined).toEqual([])
  })

  it('a sweep that finds nothing to do writes nothing', async () => {
    const s = await seeded()
    await s.store.commit(item('Fine as it is.'))
    const appends = s.lines.calls.append
    const rewrites = s.lines.calls.rewrite
    expect(await s.store.sweep()).toEqual({ expired: 0, purged: 0, redacted: 0 })
    expect([s.lines.calls.append, s.lines.calls.rewrite]).toEqual([appends, rewrites])
  })
})
