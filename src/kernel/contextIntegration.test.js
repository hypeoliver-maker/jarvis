import { describe, expect, it } from 'vitest'
import { assemble } from '../context/assemble.js'
import { createConversationLog, recentMessages } from '../memory/conversation.js'
import { createIds } from '../memory/ids.js'
import { createMemory } from '../memory/service.js'
import { openMemoryStore } from '../memory/store.js'
import { createMemoryRecords } from '../platform/records.js'
import { scriptedProvider } from '../testing/kernelFixture.js'
import { createKernel } from './kernel.js'
import { createPermissions } from './permissions.js'
import { createToolRegistry } from './registry.js'

// The ACTUAL wiring Phase 3.5 exists for: a real memory store, a real conversation log, the real context engine's assemble(), and the
// real kernel's run loop, composed together with no test fixture standing in for any of them (only the model is scripted - Ollama
// itself is Phase 3.7's concern). This is the end-to-end proof that "connect the existing Memory System, Conversation Log and Context
// Engine to the actual model-run pathway" genuinely works - src/memory/, src/context/ and src/kernel/ still import nothing from each
// other in production code (their own architecture guards enforce that); this file is the composition, and it lives here, not as a
// new src/assistant/ module (that composition ROOT is Phase 3.6, not built).

const T0 = 1_000_000

async function realMemory(env = 'real') {
  const lines = createMemoryRecords()
  const store = await openMemoryStore({ lines, now: () => T0, ids: createIds({ now: () => T0 }) })
  const USER = { type: 'user' }
  await store.commit({ op: 'ns.set', actor: USER, spec: { env, id: 'preferences', inject: 'standing' } })
  await store.commit({ op: 'ns.set', actor: USER, spec: { env, id: 'general', inject: 'retrieved' } })
  return { store, memory: createMemory({ store, env }) }
}

describe('the real pathway: memory + conversation + context assembled, then run through the real kernel', () => {
  it('a recalled memory item reaches the model as data, through a real registered memory tool set, with kernel authority intact', async () => {
    const { memory } = await realMemory()
    await memory.admin.remember({ namespace: 'general', kind: 'fact', text: 'The user holds 8% of net worth in crypto.' })
    await memory.admin.remember({ namespace: 'preferences', kind: 'preference', text: 'The user prefers concise answers.' })

    const assembled = assemble({ source: memory.source, locality: 'local', now: T0, question: 'How much crypto do I hold?', toolNames: memory.tools.map((t) => `${t.platform}.${t.capability}`) })
    expect(assembled.ok).toBe(true)
    const recalledText = assembled.context.flatMap((b) => b.items.map((i) => i.text))
    expect(recalledText.some((t) => t.includes('8% of net worth in crypto'))).toBe(true)
    expect(recalledText.some((t) => t.includes('concise answers'))).toBe(true) // standing, included though it doesn't match the question

    const registry = createToolRegistry()
    for (const def of memory.tools) registry.register(def)
    const { policy } = createPermissions()
    const kernel = createKernel({ registry, policy })
    const agent = { id: 'jarvis', instructions: 'You are J.A.R.V.I.S.', tools: memory.tools.map((t) => `${t.platform}.${t.capability}`) }
    const provider = scriptedProvider([{ text: 'About 8%, based on what you told me.' }])

    const result = await kernel.run({ agent, provider, input: { origin: 'user', text: 'How much crypto do I hold?' }, history: assembled.history, context: assembled.context })
    expect(result.status).toBe('final')
    const seen = JSON.stringify(provider.requests[0].messages)
    expect(seen).toContain('8% of net worth in crypto')
    expect(seen).toContain('concise answers')
  })

  it('an ASK-level memory.remember call the model makes is still judged by the kernel\'s policy: no standing permission, no approval, no write happens', async () => {
    const { memory } = await realMemory()
    const registry = createToolRegistry()
    for (const def of memory.tools) registry.register(def)
    const { policy } = createPermissions() // no rules granted: the default policy applies (ask-level tools need approval)
    const kernel = createKernel({ registry, policy })
    const agent = { id: 'jarvis', instructions: 'You are J.A.R.V.I.S.', tools: memory.tools.map((t) => `${t.platform}.${t.capability}`) }
    const provider = scriptedProvider([
      { toolCalls: [{ name: 'memory.remember', args: { namespace: 'general', kind: 'fact', text: 'A fact the model decided on its own.' } }] },
      { text: 'noted' },
    ])
    const result = await kernel.run({ agent, provider, input: { origin: 'user', text: 'remember this' } })
    expect(result.calls.map((c) => c.status)).toEqual(['approval_required'])
    expect(memory.admin.items({})).toEqual([]) // nothing was written: context and tools never bypass the gate
    expect(memory.admin.proposals({})).toEqual([]) // it never even reached prepare(): the gate stopped it before any handler ran
  })

  it('real conversation history, filtered by recentMessages() (whole exchanges, sensitive turns excluded), reaches the model unchanged', async () => {
    const { memory } = await realMemory()
    const lines = createMemoryRecords()
    const log = createConversationLog({ lines, now: () => T0, ids: createIds({ now: () => T0 }) })
    const { id } = await log.startConversation('real')
    await log.append({ env: 'real', conversationId: id, runId: 'run-a', status: 'ok', userText: 'A public question.', assistantText: 'A public answer.', tools: [], sensitivity: 'normal' })
    await log.append({ env: 'real', conversationId: id, runId: 'run-b', status: 'ok', userText: 'A sensitive question.', assistantText: 'A sensitive answer.', tools: [], sensitivity: 'sensitive' })
    const turns = await log.turns('real', id)
    const history = recentMessages(turns) // src/context/ never imports conversation.js; the CALLER builds history and hands it in

    const assembled = assemble({ source: memory.source, locality: 'local', now: T0, question: 'A new question.', history, toolNames: [] })
    expect(JSON.stringify(assembled.history)).not.toContain('sensitive')
    expect(JSON.stringify(assembled.history)).toContain('A public question.')

    const registry = createToolRegistry()
    const kernel = createKernel({ registry, policy: createPermissions().policy })
    const provider = scriptedProvider([{ text: 'ok' }])
    await kernel.run({ agent: { id: 'a', instructions: 'i', tools: [] }, provider, input: { origin: 'user', text: 'A new question.' }, history: assembled.history, context: assembled.context })
    expect(JSON.stringify(provider.requests[0].messages)).not.toContain('sensitive')
  })

  it('environment isolation holds end to end: a dummy-environment fact never reaches a run assembled for real', async () => {
    const { memory: real } = await realMemory('real')
    const { memory: dummy } = await realMemory('dummy')
    await real.admin.remember({ namespace: 'general', kind: 'fact', text: 'A real-environment fact about crypto.' })
    await dummy.admin.remember({ namespace: 'general', kind: 'fact', text: 'A dummy-environment fact about crypto.' })

    const assembled = assemble({ source: real.source, locality: 'local', now: T0, question: 'crypto', toolNames: [] })
    const text = JSON.stringify(assembled.context)
    expect(text).toContain('A real-environment fact')
    expect(text).not.toContain('A dummy-environment fact')
  })

  it('local-only content is excluded by assemble() itself for a cloud-bound run (the correct path) - and, as defence in depth, the kernel still refuses it even if a caller\'s assemble() call forgets the locality', async () => {
    const { store, memory } = await realMemory()
    await store.commit({ op: 'ns.set', actor: { type: 'user' }, spec: { env: 'real', id: 'localonly', egress: 'local-only', inject: 'retrieved' } })
    await memory.admin.remember({ namespace: 'localonly', kind: 'fact', text: 'A local-only detail about crypto.' })

    const forCloud = assemble({ source: memory.source, locality: 'cloud', now: T0, question: 'crypto', toolNames: [] })
    expect(JSON.stringify(forCloud.context)).not.toContain('local-only detail')

    const registry = createToolRegistry()
    const kernel = createKernel({ registry, policy: createPermissions().policy })
    const cloudProvider = scriptedProvider([{ text: 'should not be reached' }], { locality: 'cloud' })

    const mistaken = assemble({ source: memory.source, locality: 'local', now: T0, question: 'crypto', toolNames: [] }) // caller's bug: wrong locality passed to assemble()
    expect(JSON.stringify(mistaken.context)).toContain('local-only detail') // assemble() did what it was (wrongly) told
    const result = await kernel.run({ agent: { id: 'a', instructions: 'i', tools: [] }, provider: cloudProvider, input: { origin: 'user', text: 'crypto' }, context: mistaken.context })
    expect(result).toMatchObject({ status: 'error', error: { code: 'egress_denied' } }) // the kernel's own check still caught it
    expect(cloudProvider.requests).toHaveLength(0)
  })
})
