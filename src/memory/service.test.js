import { describe, expect, it } from 'vitest'
import { createMemoryRecords } from '../platform/records.js'
import { createIds } from './ids.js'
import { createMemory } from './service.js'
import { openMemoryStore } from './store.js'

// createMemory() composes the store into three least-privilege handles - admin (the user's), tools (what a model may request) and
// source (read-only, for the future context assembler) - plus watch() for new proposals (Phase 3.2, HANDOFF/05). The property under
// test throughout: nothing here lets a model's own words become an active, trusted item without the user's own admin handle acting.

const USER = { type: 'user' }
const T0 = 1_000_000

async function openStore(envs = ['real']) {
  const lines = createMemoryRecords()
  const store = await openMemoryStore({ lines, now: () => T0, ids: createIds({ now: () => T0 }) })
  for (const env of envs) await store.commit({ op: 'ns.set', actor: USER, spec: { env, id: 'general' } })
  return store
}

describe('shape', () => {
  it('returns exactly admin, tools, source and watch', async () => {
    const memory = createMemory({ store: await openStore(), env: 'real' })
    expect(Object.keys(memory).sort()).toEqual(['admin', 'source', 'tools', 'watch'])
    expect(Array.isArray(memory.tools)).toBe(true)
    expect(memory.tools.map((t) => t.capability).sort()).toEqual(['forget', 'remember', 'search', 'update'])
    expect(typeof memory.watch).toBe('function')
  })

  it('source has no write methods at all - only what a read-only assembler needs', async () => {
    const { source } = createMemory({ store: await openStore(), env: 'real' })
    expect(typeof source.search).toBe('function')
    expect(typeof source.standing).toBe('function')
    expect(typeof source.items).toBe('function')
    expect(typeof source.namespaces).toBe('function')
    for (const key of ['remember', 'update', 'forget', 'commit', 'admin', 'acceptProposal']) expect(source[key]).toBeUndefined()
  })

  it('source.items and source.namespaces are raw, unscored, env-scoped reads - structurally a ContextSource (src/context/sources.js) with no import needed either way', async () => {
    const store = await openStore()
    const { admin, source } = createMemory({ store, env: 'real' })
    await admin.remember({ namespace: 'general', kind: 'fact', text: 'Raw read, no scoring.' })
    expect(source.items({})).toEqual(admin.items({}))
    expect(source.namespaces()).toEqual(admin.namespaces())
  })
})

describe('admin: the user\'s own direct writes (trust "user", never a proposal)', () => {
  it('remember creates an ACTIVE item immediately, trust user, source user_command', async () => {
    const { admin } = createMemory({ store: await openStore(), env: 'real' })
    const { id } = await admin.remember({ namespace: 'general', kind: 'fact', text: 'I like tea.' })
    expect(admin.item(id)).toMatchObject({ text: 'I like tea.', trust: 'user', source: { type: 'user_command' }, status: 'active' })
    expect(admin.proposals({})).toEqual([]) // no proposal was ever involved
  })

  it('a caller cannot make remember write anything but trust "user": there is no parameter for it', async () => {
    const { admin } = createMemory({ store: await openStore(), env: 'real' })
    const { id } = await admin.remember({ namespace: 'general', kind: 'fact', text: 'x', trust: 'assistant' })
    expect(admin.item(id).trust).toBe('user') // the extra field is simply not read
  })

  it('update, forget and undelete delegate to the store with the field named "rev" mapped to expectedRev', async () => {
    const { admin } = createMemory({ store: await openStore(), env: 'real' })
    const created = await admin.remember({ namespace: 'general', kind: 'fact', text: 'Version one.' })
    await admin.update({ id: created.id, rev: created.rev, patch: { text: 'Version two.' } })
    expect(admin.item(created.id)).toMatchObject({ text: 'Version two.', rev: 2 })
    await admin.forget({ id: created.id, rev: 2 })
    expect(admin.item(created.id)).toMatchObject({ status: 'deleted' })
    await admin.undelete({ id: created.id, rev: 3 })
    expect(admin.item(created.id)).toMatchObject({ status: 'active' })
  })

  it('a stale rev is refused, matching store.js exactly', async () => {
    const { admin } = createMemory({ store: await openStore(), env: 'real' })
    const created = await admin.remember({ namespace: 'general', kind: 'fact', text: 'x' })
    await expect(admin.update({ id: created.id, rev: 999, patch: { text: 'y' } })).rejects.toMatchObject({ code: 'stale_revision' })
  })

  it('purge removes the item; setNamespace configures a namespace; wipeEnvironment needs the confirm word', async () => {
    const { admin } = createMemory({ store: await openStore(), env: 'real' })
    const created = await admin.remember({ namespace: 'general', kind: 'fact', text: 'Gone soon.' })
    await admin.purge({ id: created.id })
    expect(admin.item(created.id)).toBeNull()
    await admin.setNamespace({ id: 'notes', label: 'Notes' })
    expect(admin.namespaces().map((n) => n.id)).toContain('notes')
    await expect(admin.wipeEnvironment({ confirm: 'nope' })).rejects.toMatchObject({ code: 'confirmation_required' })
    await admin.wipeEnvironment({ confirm: 'real' })
    expect(admin.namespaces()).toEqual([])
  })

  it('read methods (items, namespaces, proposals, history, integrity) never need an env argument and match the store', async () => {
    const store = await openStore()
    const { admin } = createMemory({ store, env: 'real' })
    await admin.remember({ namespace: 'general', kind: 'fact', text: 'x' })
    expect(admin.items({})).toEqual(store.items({ env: 'real' }))
    expect(admin.namespaces()).toEqual(store.namespaces('real'))
    expect(admin.integrity()).toEqual(store.integrity())
  })

  it('sweep delegates to the store\'s housekeeping', async () => {
    const { admin } = createMemory({ store: await openStore(), env: 'real' })
    expect(await admin.sweep()).toEqual({ expired: 0, purged: 0, redacted: 0 })
  })

  it('accepts and rejects a proposal; an edited acceptance is trust "user", a verbatim one is "user_approved"', async () => {
    const store = await openStore()
    const { admin, tools } = createMemory({ store, env: 'real' })
    const remember = tools.find((t) => t.capability === 'remember')
    await remember.run({ namespace: 'general', kind: 'fact', text: 'As proposed.' })
    const [proposed] = admin.proposals({ status: 'pending' })
    const { itemId } = await admin.acceptProposal({ id: proposed.id })
    expect(admin.item(itemId)).toMatchObject({ trust: 'user_approved', text: 'As proposed.' })

    await remember.run({ namespace: 'general', kind: 'fact', text: 'Will be edited.' })
    const [second] = admin.proposals({ status: 'pending' })
    const edited = await admin.acceptProposal({ id: second.id, editedText: 'Edited by the user.' })
    expect(admin.item(edited.itemId)).toMatchObject({ trust: 'user', text: 'Edited by the user.' })

    await remember.run({ namespace: 'general', kind: 'fact', text: 'Will be rejected.' })
    const [third] = admin.proposals({ status: 'pending' })
    await admin.rejectProposal({ id: third.id })
    expect(admin.proposals({ status: 'rejected' }).map((p) => p.id)).toContain(third.id)
  })
})

describe('watch(): notified of every proposal a tool call raises', () => {
  it('calls every subscriber once per proposal', async () => {
    const store = await openStore()
    const { tools, watch } = createMemory({ store, env: 'real' })
    const a = []
    const b = []
    watch((p) => a.push(p.id))
    watch((p) => b.push(p.id))
    await tools.find((t) => t.capability === 'remember').run({ namespace: 'general', kind: 'fact', text: 'x' })
    expect(a).toHaveLength(1)
    expect(b).toHaveLength(1)
    expect(a[0]).toBe(b[0])
  })

  it('unsubscribing stops further notifications to that watcher only', async () => {
    const store = await openStore()
    const { tools, watch } = createMemory({ store, env: 'real' })
    const seen = []
    const stop = watch((p) => seen.push(p.id))
    await tools.find((t) => t.capability === 'remember').run({ namespace: 'general', kind: 'fact', text: 'one' })
    stop()
    await tools.find((t) => t.capability === 'remember').run({ namespace: 'general', kind: 'fact', text: 'two' })
    expect(seen).toHaveLength(1)
  })

  it('a watcher that throws never breaks the proposal it was notified about', async () => {
    const store = await openStore()
    const { tools, admin, watch } = createMemory({ store, env: 'real' })
    watch(() => {
      throw new Error('a broken subscriber')
    })
    const result = await tools.find((t) => t.capability === 'remember').run({ namespace: 'general', kind: 'fact', text: 'still proposed' })
    expect(result).toMatch(/waiting/i)
    expect(admin.proposals({ status: 'pending' })).toHaveLength(1)
  })
})

describe('source: read-only, for the future context assembler', () => {
  it('search finds active items and never reaches into a never-inject namespace', async () => {
    const store = await openStore()
    await store.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'secret', inject: 'never' } })
    await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'fact', text: 'Findable words.', trust: 'user', source: { type: 'user_command' } })
    await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'secret', kind: 'fact', text: 'Hidden findable words.', trust: 'user', source: { type: 'user_command' } })
    const { source } = createMemory({ store, env: 'real' })
    expect(source.search('findable').map((i) => i.text)).toEqual(['Findable words.'])
  })

  it('standing returns only items from standing-inject namespaces', async () => {
    const store = await openStore()
    await store.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'profile', inject: 'standing' } })
    await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'profile', kind: 'fact', text: 'Lives in a standing namespace.', trust: 'user', source: { type: 'user_command' } })
    await store.commit({ op: 'item.create', actor: USER, env: 'real', namespace: 'general', kind: 'fact', text: 'Lives in a retrieved namespace.', trust: 'user', source: { type: 'user_command' } })
    const { source } = createMemory({ store, env: 'real' })
    expect(source.standing().map((i) => i.text)).toEqual(['Lives in a standing namespace.'])
  })
})

describe('environment pinning', () => {
  it('two services over the same store, pinned to different environments, never cross', async () => {
    const store = await openStore(['real', 'dummy'])
    const real = createMemory({ store, env: 'real' })
    const dummy = createMemory({ store, env: 'dummy' })
    await real.admin.remember({ namespace: 'general', kind: 'fact', text: 'Real.' })
    await dummy.admin.remember({ namespace: 'general', kind: 'fact', text: 'Dummy.' })
    expect(real.admin.items({}).map((i) => i.text)).toEqual(['Real.'])
    expect(dummy.admin.items({}).map((i) => i.text)).toEqual(['Dummy.'])
  })
})
