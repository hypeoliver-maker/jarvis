import { describe, expect, it } from 'vitest'
import { createMemoryRecords } from '../platform/records.js'
import { parseMemoryCommand, runMemoryCommand } from './commands.js'
import { createIds } from './ids.js'
import { createMemory } from './service.js'
import { openMemoryStore } from './store.js'

// A terminal-style surface for the user's OWN direct memory writes (write path 1, HANDOFF/05: explicit user command through trusted
// code - never a proposal). English and Danish, matching src/core/terminal/commands.js's own bilingual keyword style. Not wired into
// the production terminal yet (decision D7): these tests exercise the parser and the executor on their own.

const USER = { type: 'user' }

async function adminOf() {
  const lines = createMemoryRecords()
  const store = await openMemoryStore({ lines, now: () => 1_000_000, ids: createIds({ now: () => 1_000_000 }) })
  await store.commit({ op: 'ns.set', actor: USER, spec: { env: 'real', id: 'general' } })
  return createMemory({ store, env: 'real' }).admin
}

describe('parseMemoryCommand', () => {
  it.each([
    ['remember I like tea', { op: 'remember', text: 'I like tea' }],
    ['Remember that I like tea', { op: 'remember', text: 'I like tea' }],
    ['husk jeg drikker te', { op: 'remember', text: 'jeg drikker te' }],
    ['husk at jeg drikker te', { op: 'remember', text: 'jeg drikker te' }],
    ['forget the tea thing', { op: 'forget', query: 'the tea thing' }],
    ['glem det der med te', { op: 'forget', query: 'det der med te' }],
  ])('parses %j', (input, expected) => {
    expect(parseMemoryCommand(input)).toEqual(expected)
  })

  it.each(['what is my net worth', '', '   ', 'remember', 'remember   ', 'forget', 'rememberings are nice'])('is not a memory command: %j', (input) => {
    expect(parseMemoryCommand(input)).toBeNull()
  })

  it('rejects non-string input instead of throwing', () => {
    expect(parseMemoryCommand(undefined)).toBeNull()
  })
})

describe('runMemoryCommand', () => {
  it('remember writes an active item directly, trust user, and confirms in words', async () => {
    const admin = await adminOf()
    const result = await runMemoryCommand({ op: 'remember', text: 'I like tea.' }, admin)
    expect(result.text).toMatch(/i like tea/i)
    expect(admin.items({ status: 'active' })).toMatchObject([{ text: 'I like tea.', trust: 'user' }])
  })

  it('remember refuses credential-shaped text without crashing, and writes nothing', async () => {
    const admin = await adminOf()
    const result = await runMemoryCommand({ op: 'remember', text: 'my password is hunter2!' }, admin)
    expect(result.text).toMatch(/password/i)
    expect(admin.items({})).toEqual([])
  })

  it('forget deletes the one active item whose words match the query', async () => {
    const admin = await adminOf()
    await admin.remember({ namespace: 'general', kind: 'fact', text: 'I like tea.' })
    const result = await runMemoryCommand({ op: 'forget', query: 'tea' }, admin)
    expect(result.text).toMatch(/forgot/i)
    expect(admin.items({ status: 'active' })).toEqual([])
  })

  it('forget with no match says so, and changes nothing', async () => {
    const admin = await adminOf()
    const result = await runMemoryCommand({ op: 'forget', query: 'tea' }, admin)
    expect(result.text).toMatch(/don't have anything/i)
  })

  it('forget with more than one match asks instead of guessing, and changes nothing', async () => {
    const admin = await adminOf()
    await admin.remember({ namespace: 'general', kind: 'fact', text: 'I like green tea.' })
    await admin.remember({ namespace: 'general', kind: 'fact', text: 'I like black tea.' })
    const result = await runMemoryCommand({ op: 'forget', query: 'tea' }, admin)
    expect(result.text).toMatch(/more than one/i)
    expect(admin.items({ status: 'active' })).toHaveLength(2)
  })

  it('a null parse (not a memory command) is handled gracefully', async () => {
    const admin = await adminOf()
    const result = await runMemoryCommand(null, admin)
    expect(result.text).toMatch(/not a memory command/i)
  })
})
