import { describe, expect, it } from 'vitest'
import { fakeOllama, modelSays } from './fakeOllama.js'

// fakeOllama stands in for the network between the provider and Ollama. Every provider test talks to it, so it has to behave like the
// real /api/chat and /api/tags (reply shape, error modes, abort) or those tests prove nothing. The reply shape follows Ollama's documented
// non-streaming reply and the fields src/core/services/ai/ollama.js reads; real captured replies replace the illustrative numbers in Phase 2.3.
const BASE = 'http://127.0.0.1:11434'
const chatBody = (messages = [{ role: 'user', content: 'hi' }]) => JSON.stringify({ model: 'gpt-oss:20b', messages, stream: false })
const post = (wire, init = {}) => wire.fetchImpl(`${BASE}/api/chat`, { method: 'POST', body: chatBody(), ...init })

describe('fakeOllama', () => {
  it('lists its models with the capabilities the real Ollama reports: only gpt-oss can call tools', async () => {
    const wire = fakeOllama({ models: ['gpt-oss:20b', 'llama3:latest'] })
    const { models } = await (await wire.fetchImpl(`${BASE}/api/tags`)).json()
    expect(models.map((m) => [m.name, m.capabilities])).toEqual([
      ['gpt-oss:20b', ['completion', 'tools', 'thinking']],
      ['llama3:latest', ['completion']],
    ])
  })

  it('answers /api/chat in Ollama\'s reply shape and records the request it was sent', async () => {
    const wire = fakeOllama({ replies: ['{"text":"hi","toolCalls":[]}'] })
    const res = await post(wire)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ model: 'gpt-oss:20b', done: true, done_reason: 'stop', message: { role: 'assistant', content: '{"text":"hi","toolCalls":[]}' } })
    expect(typeof body.message.thinking).toBe('string')
    for (const field of ['total_duration', 'load_duration', 'prompt_eval_count', 'prompt_eval_duration', 'eval_count', 'eval_duration']) expect(typeof body[field]).toBe('number')
    expect(wire.chatCalls).toEqual([{ model: 'gpt-oss:20b', messages: [{ role: 'user', content: 'hi' }], stream: false }])
  })

  it('lets a scripted reply choose its reasoning text and finish reason', async () => {
    const wire = fakeOllama({ replies: [{ content: '', thinking: 'used the whole budget', doneReason: 'length' }] })
    const body = await (await post(wire)).json()
    expect([body.message.content, body.message.thinking, body.done_reason]).toEqual(['', 'used the whole budget', 'length'])
  })

  it('hands out scripted replies in order, lets a function answer from the request, and never runs dry silently', async () => {
    const wire = fakeOllama({ replies: ['first', (body, index) => `second (request ${index + 1} had ${body.messages.length} message)`] })
    expect((await (await post(wire)).json()).message.content).toBe('first')
    expect((await (await post(wire)).json()).message.content).toBe('second (request 2 had 1 message)')
    await expect(post(wire)).rejects.toThrow(/no scripted reply left/)
  })

  it('a single function as the script answers every request', async () => {
    const wire = fakeOllama({ replies: (_body, index) => `answer ${index + 1}` })
    expect((await (await post(wire)).json()).message.content).toBe('answer 1')
    expect((await (await post(wire)).json()).message.content).toBe('answer 2')
  })

  it.each([
    ['an HTTP error', { status: 500 }, async (res) => expect(res.status).toBe(500)],
    ['an unreadable body', { unreadable: true }, async (res) => { expect(res.status).toBe(200); await expect(res.json()).rejects.toThrow() }],
  ])('can fail as %s', async (_label, reply, check) => {
    await check(await post(fakeOllama({ replies: [reply] })))
  })

  it('can fail like a dead network: the request itself throws', async () => {
    const wire = fakeOllama({ replies: [{ throws: new TypeError('fetch failed') }] })
    await expect(post(wire)).rejects.toThrow('fetch failed')
  })

  it('a request that hangs stays pending until the caller aborts it, and then rejects as an abort', async () => {
    const wire = fakeOllama({ replies: [{ hang: true }] })
    const ctrl = new AbortController()
    const pending = post(wire, { signal: ctrl.signal })
    await wire.waitForChat(1)
    ctrl.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('never sends a request whose signal is already aborted (nothing is recorded, nothing is consumed)', async () => {
    const wire = fakeOllama({ replies: ['unused'] })
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(post(wire, { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(wire.calls).toHaveLength(0)
    expect((await (await post(wire)).json()).message.content).toBe('unused')
  })

  it('answers any other path with 404, like a server that does not know it', async () => {
    const wire = fakeOllama()
    expect((await wire.fetchImpl(`${BASE}/api/show`, { method: 'POST', body: '{}' })).status).toBe(404)
  })

  it('modelSays writes what a schema-constrained model would put in message.content', () => {
    expect(JSON.parse(modelSays({ text: 'hi' }))).toEqual({ text: 'hi', toolCalls: [] })
    expect(JSON.parse(modelSays({ toolCalls: [{ name: 'a.b', args: { x: 1 } }] }))).toEqual({ text: '', toolCalls: [{ name: 'a.b', args: { x: 1 } }] })
  })
})
