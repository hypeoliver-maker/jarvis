import { describe, expect, it } from 'vitest'
import { createMemoryRecords } from '../platform/records.js'
import { createIds } from './ids.js'
import { refOf } from './schema.js'
import { openMemoryStore } from './store.js'
import { createMemoryTools, defaultSearch } from './tools.js'

// The authority boundary of the model-facing memory tools (Phase 3.2, HANDOFF/05): memory.search only ever reads, and
// memory.remember/update/forget NEVER write an item directly - they only ever raise a proposal. These tests run against a REAL store
// (in-memory records), never a mock, so "no item exists yet" is checked the same way store.test.js checks everything else.

const USER = { type: 'user' }
const T0 = 1_000_000

async function openStore(env = ['real']) {
  const lines = createMemoryRecords()
  const store = await openMemoryStore({ lines, now: () => T0, ids: createIds({ now: () => T0 }) })
  for (const e of env) await store.commit({ op: 'ns.set', actor: USER, spec: { env: e, id: 'general' } })
  return store
}

const toolOf = (defs, capability) => defs.find((d) => d.capability === capability)

describe('shape', () => {
  it('declares exactly the four memory operations, each with one authority level', async () => {
    const store = await openStore()
    const defs = createMemoryTools({ store, env: 'real' })
    expect(defs.map((d) => ({ name: `${d.platform}.${d.capability}`, authority: d.authority }))).toEqual([
      { name: 'memory.search', authority: 'read' },
      { name: 'memory.remember', authority: 'ask' },
      { name: 'memory.update', authority: 'ask' },
      { name: 'memory.forget', authority: 'ask' },
    ])
  })

  it('every params schema is a plain object type naming only its declared, required properties', async () => {
    const store = await openStore()
    for (const def of createMemoryTools({ store, env: 'real' })) {
      expect(def.params.type).toBe('object')
      for (const name of def.params.required ?? []) expect(def.params.properties).toHaveProperty(name)
      expect(typeof def.run).toBe('function')
    }
  })

  it('none of the four tools ever accepts or reads an "env" argument: the run is pinned, not the model', async () => {
    const store = await openStore()
    for (const def of createMemoryTools({ store, env: 'real' })) expect(def.params.properties).not.toHaveProperty('env')
  })
})

describe('memory.search (read)', () => {
  async function seeded() {
    const store = await openStore()
    await store.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'secret', inject: 'never' } })
    const tea = await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'fact', text: 'The user drinks green tea every morning.', trust: 'user', source: { type: 'user_command' } })
    await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'fact', text: 'The user drives a blue car.', trust: 'user', source: { type: 'user_command' } })
    await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'secret', kind: 'fact', text: 'The vault code involves tea leaves.', trust: 'user', source: { type: 'user_command' } })
    const defs = createMemoryTools({ store, env: 'real' })
    return { store, defs, tea }
  }

  it('finds an active item by a word in its text, and nothing unrelated', async () => {
    const { defs } = await seeded()
    const result = await toolOf(defs, 'search').run({ query: 'tea' })
    expect(result.data.map((i) => i.text)).toEqual(['The user drinks green tea every morning.'])
  })

  it('never returns an item from a namespace marked never-inject, even on an exact text match', async () => {
    const { defs } = await seeded()
    // "vault", "code" and "leaves" are unique to the hidden item's text: no visible item shares any of these words, so a non-empty hit
    // would only be possible by reaching into the never-inject namespace.
    const result = await toolOf(defs, 'search').run({ query: 'vault code leaves' })
    expect(result.data).toEqual([])
    expect(result.text).toBe('Nothing found.')
  })

  it('touches nothing: no proposal and no item is created by a search', async () => {
    const { store, defs } = await seeded()
    const before = { items: store.items({ env: 'real' }).length, proposals: store.proposals({ env: 'real' }).length }
    await toolOf(defs, 'search').run({ query: 'tea' })
    expect({ items: store.items({ env: 'real' }).length, proposals: store.proposals({ env: 'real' }).length }).toEqual(before)
  })

  it('respects an explicit namespace filter', async () => {
    const { defs } = await seeded()
    expect((await toolOf(defs, 'search').run({ query: 'tea', namespace: 'general' })).data).toHaveLength(1)
    expect((await toolOf(defs, 'search').run({ query: 'tea', namespace: 'nonexistent' })).data).toEqual([])
  })

  it('the default retriever can be used directly, e.g. by a future context assembler', async () => {
    const { store } = await seeded()
    const search = defaultSearch(store, 'real')
    expect(search('green tea').map((i) => i.text)).toEqual(['The user drinks green tea every morning.'])
  })
})

describe('memory.remember (ask): never writes an item, only ever proposes one', () => {
  it('creates a pending proposal, not an active item', async () => {
    const store = await openStore()
    const defs = createMemoryTools({ store, env: 'real' })
    const before = store.items({ env: 'real' })
    const result = await toolOf(defs, 'remember').run({ namespace: 'general', kind: 'fact', text: 'The user prefers short answers.' })
    expect(store.items({ env: 'real' })).toEqual(before) // still nothing active
    const pending = store.proposals({ env: 'real', status: 'pending' })
    expect(pending).toHaveLength(1)
    expect(pending[0]).toMatchObject({ kind: 'remember', payload: { namespace: 'general', kind: 'fact', text: 'The user prefers short answers.' } })
    expect(result).toMatch(/waiting/i)
  })

  it('notifies a watcher with the new proposal, exactly once', async () => {
    const store = await openStore()
    const seen = []
    const defs = createMemoryTools({ store, env: 'real', onProposal: (p) => seen.push(p) })
    await toolOf(defs, 'remember').run({ namespace: 'general', kind: 'fact', text: 'Noted.' })
    expect(seen).toHaveLength(1)
    expect(seen[0].payload.text).toBe('Noted.')
  })

  it('refuses an unknown namespace as a clear message, and creates no proposal', async () => {
    const store = await openStore()
    const defs = createMemoryTools({ store, env: 'real' })
    const before = store.proposals({ env: 'real' }).length
    const result = await toolOf(defs, 'remember').run({ namespace: 'nonexistent', kind: 'fact', text: 'x' })
    expect(result.text).toMatch(/no such namespace|nonexistent/i)
    expect(store.proposals({ env: 'real' })).toHaveLength(before)
  })

  it('refuses credential-shaped text and creates no proposal', async () => {
    const store = await openStore()
    const defs = createMemoryTools({ store, env: 'real' })
    const result = await toolOf(defs, 'remember').run({ namespace: 'general', kind: 'fact', text: 'my password is hunter2!' })
    expect(result.text).toMatch(/password/i)
    expect(store.proposals({ env: 'real' })).toEqual([])
  })

  it('an env field slipped into the arguments is ignored: the proposal still lands in the pinned environment', async () => {
    const store = await openStore(['real', 'dummy'])
    const defs = createMemoryTools({ store, env: 'real' })
    await toolOf(defs, 'remember').run({ namespace: 'general', kind: 'fact', text: 'pinned', env: 'dummy' })
    expect(store.proposals({ env: 'dummy' })).toEqual([])
    expect(store.proposals({ env: 'real' })).toHaveLength(1)
  })
})

describe('memory.update and memory.forget (ask): the item is untouched until the user accepts', () => {
  async function withItem() {
    const store = await openStore()
    const created = await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'fact', text: 'Old words.', trust: 'user', source: { type: 'user_command' } })
    const defs = createMemoryTools({ store, env: 'real' })
    return { store, defs, created }
  }

  it('update proposes new words; the item keeps its old text and revision', async () => {
    const { store, defs, created } = await withItem()
    const result = await toolOf(defs, 'update').run({ namespace: 'general', ref: refOf(created.id, created.rev), text: 'New words.' })
    expect(store.item('real', created.id)).toMatchObject({ text: 'Old words.', rev: 1 })
    expect(store.proposals({ env: 'real', status: 'pending' })[0]).toMatchObject({ kind: 'update', payload: { id: created.id, rev: 1, text: 'New words.' } })
    expect(result).toMatch(/waiting/i)
  })

  it('forget proposes deletion; the item stays active', async () => {
    const { store, defs, created } = await withItem()
    await toolOf(defs, 'forget').run({ namespace: 'general', ref: refOf(created.id, created.rev) })
    expect(store.item('real', created.id)).toMatchObject({ status: 'active' })
    expect(store.proposals({ env: 'real', status: 'pending' })[0]).toMatchObject({ kind: 'forget', payload: { id: created.id, rev: 1 } })
  })

  it('a malformed reference is refused before anything is proposed', async () => {
    const { store, defs } = await withItem()
    const before = store.proposals({ env: 'real' }).length
    const result = await toolOf(defs, 'update').run({ namespace: 'general', ref: 'not-a-ref', text: 'x' })
    expect(result.text).toMatch(/not valid/i)
    expect(store.proposals({ env: 'real' })).toHaveLength(before)
  })

  it('a stale revision is refused with a clear message', async () => {
    const { store, defs, created } = await withItem()
    await store.commit({ op: 'item.update', actor: USER, env: 'real', id: created.id, patch: { text: 'Changed by the user first.' } })
    const result = await toolOf(defs, 'update').run({ namespace: 'general', ref: refOf(created.id, created.rev), text: 'Too late.' })
    expect(result.text).toMatch(/changed/i)
    expect(store.proposals({ env: 'real' })).toEqual([])
  })

  it('scope() reports the namespace (and, once parseable, the item id) for a future permission rule', async () => {
    const { defs, created } = await withItem()
    const update = toolOf(defs, 'update')
    expect(update.scope({ namespace: 'general', ref: refOf(created.id, created.rev), text: 'x' })).toMatchObject({ namespace: 'general', id: created.id })
  })
})

describe('environment pinning', () => {
  it('the same store, opened as two tool sets, never lets one environment see the other', async () => {
    const store = await openStore(['real', 'dummy'])
    const real = createMemoryTools({ store, env: 'real' })
    const dummy = createMemoryTools({ store, env: 'dummy' })
    await toolOf(real, 'remember').run({ namespace: 'general', kind: 'fact', text: 'Real fact.' })
    await toolOf(dummy, 'remember').run({ namespace: 'general', kind: 'fact', text: 'Dummy fact.' })
    expect(store.proposals({ env: 'real' }).map((p) => p.payload.text)).toEqual(['Real fact.'])
    expect(store.proposals({ env: 'dummy' }).map((p) => p.payload.text)).toEqual(['Dummy fact.'])
    expect((await toolOf(real, 'search').run({ query: 'dummy' })).data).toEqual([])
  })
})
