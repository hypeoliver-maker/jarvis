import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { assertProvider, normalizeResponse } from '../../../kernel/index.js'
import { fakeOllama, modelSays as say } from '../../../testing/fakeOllama.js'
import { profileFor } from '../../config/ai.js'
import { AiError, CONTEXT_TOKENS, MAX_REPLY_TOKENS, resetModel } from './ollama.js'
import { createOllamaProvider, MAX_PROMPT_TOKENS } from './ollamaProvider.js'
import { encodeConversation, estimateTokens, MAX_TOOL_CALLS, ReplyError } from './structuredProtocol.js'

// The Ollama provider: the kernel's model port on one side, the existing Ollama client (`chat()`) on the other. Every test talks to
// fakeOllama, and the global fetch is stubbed to throw, so a test that forgot its fake wire fails loudly instead of reaching a real Ollama.
const PARAMS = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
const TOOLS = [
  { name: 'demo.echo', description: 'Echo the text back.', params: PARAMS },
  { name: 'demo.note_add', description: 'Add one note.', params: PARAMS },
  { name: 'demo.notes_wipe', description: 'Delete every note.', params: { type: 'object', properties: {} } },
]
const MESSAGES = [
  { role: 'system', content: 'You are a test agent.' },
  { role: 'user', content: 'echo hello', origin: 'user' },
]
const ECHO_CALL = say({ toolCalls: [{ name: 'demo.echo', args: { text: 'hello' } }] })

beforeEach(() => {
  resetModel()
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw new Error('a provider test tried to reach the real network')
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

function setup(replies, config = {}) {
  const wire = fakeOllama({ replies })
  const provider = createOllamaProvider({ fetchImpl: wire.fetchImpl, model: 'gpt-oss:20b', ...config })
  return { wire, provider }
}
const ask = (provider, over = {}) => provider.chat({ messages: MESSAGES, tools: TOOLS, ...over })
const deepFreeze = (o) => {
  Object.values(o).forEach((v) => v && typeof v === 'object' && deepFreeze(v))
  return Object.freeze(o)
}

describe('createOllamaProvider', () => {
  it('is a model provider for the kernel port: an id, a locality and chat()', () => {
    const provider = createOllamaProvider()
    expect(() => assertProvider(provider)).not.toThrow()
    expect([provider.id, provider.locality]).toEqual(['ollama', 'local'])
  })

  it.each([
    ['a registry', { registry: {} }],
    ['a policy', { policy: { evaluate() {}, commit() {} } }],
    ['an admin handle', { admin: { grant() {} } }],
    ['tool handlers', { handlers: { 'demo.echo': () => 'x' } }],
    ['tools', { tools: TOOLS }],
    ['permission rules', { permissions: [] }],
  ])('refuses to be handed %s: a provider is configured with plain settings only', (_label, config) => {
    expect(() => createOllamaProvider(config)).toThrow(TypeError)
  })

  it.each([
    ['a fetchImpl that is not a function', { fetchImpl: 'fetch' }, /fetchImpl must be a function/],
    ['a model that is not a name', { model: 5 }, /model must be a model name/],
    ['an empty model name', { model: '' }, /model must be a model name/],
    ['a configuration that is a string', 'gpt-oss:20b', /configuration must be an object/],
    ['a configuration that is a number', 5, /configuration must be an object/],
    ['a configuration that is an array', [], /configuration must be an object/],
    ['a null configuration', null, /configuration must be an object/],
  ])('refuses %s', (_label, config, message) => {
    expect(() => createOllamaProvider(config)).toThrow(TypeError)
    expect(() => createOllamaProvider(config)).toThrow(message)
  })

  it('cannot be modified once made: nobody can swap its chat() for something else', () => {
    const provider = createOllamaProvider()
    expect(() => {
      provider.chat = () => ({})
    }).toThrow(TypeError)
  })

  it('imports nothing but the Ollama client and the protocol codec: no kernel, no permissions, no handlers (whichever way a module is loaded)', () => {
    // `from 'x'`, a bare `import 'x'`, `import('x')` and `require('x')` all count.
    const importsOf = (file) => {
      const source = readFileSync(path.join(__dirname, file), 'utf8')
      const found = [...source.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1])
      return [...new Set(found)].sort()
    }
    expect(importsOf('ollamaProvider.js')).toEqual(['./ollama.js', './structuredProtocol.js'])
    expect(importsOf('structuredProtocol.js')).toEqual([])
  })
})

describe('the request to Ollama', () => {
  it('is one POST to /api/chat that is not streamed, for the model it was given', async () => {
    const { wire, provider } = setup([say({ text: 'hi' })])
    await ask(provider)
    expect(wire.calls.map((c) => [c.method, c.path])).toEqual([['POST', '/api/chat']])
    expect(wire.chatCalls[0]).toMatchObject({ model: 'gpt-oss:20b', stream: false })
  })

  it("reuses the existing client's settings for gpt-oss: reasoning level, keep-alive and the same 8192-token window as the terminal", async () => {
    const { wire, provider } = setup([say({ text: 'hi' })])
    await ask(provider)
    expect(wire.chatCalls[0]).toMatchObject({ think: 'low', keep_alive: '30m', options: { temperature: 0, num_ctx: 8192 } })
  })

  it('constrains the reply with a JSON schema whose tool names are exactly the tools it was given', async () => {
    const { wire, provider } = setup([say({ text: 'hi' })])
    await ask(provider)
    const { format } = wire.chatCalls[0]
    expect(format.required).toEqual(['text', 'toolCalls'])
    expect(format.properties.toolCalls.maxItems).toBe(MAX_TOOL_CALLS)
    expect(format.properties.toolCalls.items.properties.name.enum).toEqual(['demo.echo', 'demo.note_add', 'demo.notes_wipe'])
  })

  it('with no tools asks for { text } only', async () => {
    const { wire, provider } = setup([say({ text: 'hi' })])
    await provider.chat({ messages: MESSAGES, tools: [] })
    expect(wire.chatCalls[0].format.properties).toEqual({ text: { type: 'string' } })
    expect(JSON.stringify(wire.chatCalls[0])).not.toContain('"enum"')
  })

  it('sends the instructions and tool list as the system message, and the user text unchanged and without its origin', async () => {
    const { wire, provider } = setup([say({ text: 'hi' })])
    await ask(provider)
    const [system, user] = wire.chatCalls[0].messages
    expect(system.role).toBe('system')
    expect(system.content.startsWith('You are a test agent.')).toBe(true)
    for (const t of TOOLS) expect(system.content).toContain(t.name)
    expect(user).toEqual({ role: 'user', content: 'echo hello' })
  })

  it('looks the installed model up when none was configured, the same way the terminal does', async () => {
    const { wire, provider } = setup([say({ text: 'hi' })], { model: undefined })
    await ask(provider)
    expect(wire.calls.map((c) => [c.method, c.path])).toEqual([
      ['GET', '/api/tags'],
      ['POST', '/api/chat'],
    ])
    expect(wire.chatCalls[0].model).toBe('gpt-oss:20b')
  })

  it('passes the abort signal on to the request', async () => {
    const ctrl = new AbortController()
    const { wire, provider } = setup([say({ text: 'hi' })])
    await ask(provider, { signal: ctrl.signal })
    expect(wire.calls[0].signal).toBe(ctrl.signal)
  })

  it('does not change the messages or tools it was given', async () => {
    const { provider } = setup([say({ text: 'hi' })])
    const input = { messages: deepFreeze(structuredClone(MESSAGES)), tools: deepFreeze(structuredClone(TOOLS)) }
    await expect(provider.chat(input)).resolves.toBeDefined()
  })

  it('carries a whole tool round trip: the assistant turn as its own JSON, the results as one framed user message', async () => {
    const { wire, provider } = setup([say({ text: 'done' })])
    await provider.chat({
      messages: [
        ...MESSAGES,
        { role: 'assistant', content: '', toolCalls: [{ id: 'call-1', name: 'demo.echo', args: { text: 'hello' } }] },
        { role: 'tool', callId: 'call-1', name: 'demo.echo', content: 'hello' },
      ],
      tools: TOOLS,
    })
    const sent = wire.chatCalls[0].messages
    expect(sent.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(JSON.parse(sent[2].content)).toEqual({ text: '', toolCalls: [{ name: 'demo.echo', args: { text: 'hello' } }] })
    expect(sent[3].content).toMatch(/^TOOL RESULTS/)
    expect(sent[3].content).toContain('1. "demo.echo" -> "hello"')
  })
})

describe('what the provider returns', () => {
  it('a tool-call reply becomes port tool calls (name and args only) with finish "tool_calls"', async () => {
    const { provider } = setup([ECHO_CALL])
    expect(await ask(provider)).toEqual({ text: '', toolCalls: [{ name: 'demo.echo', args: { text: 'hello' } }], finish: 'tool_calls' })
  })

  it('a final answer becomes text and no calls', async () => {
    const { provider } = setup([say({ text: 'Hello there.' })])
    expect(await ask(provider)).toEqual({ text: 'Hello there.', toolCalls: [], finish: 'stop' })
  })

  it("never returns the model's hidden reasoning", async () => {
    const { provider } = setup([{ content: say({ text: 'hi' }), thinking: 'SECRET-REASONING-42' }])
    expect(JSON.stringify(await ask(provider))).not.toContain('SECRET-REASONING-42')
  })

  it("everything it returns passes the kernel port's own normalization unchanged", async () => {
    const contents = [
      say({ text: 'a' }),
      ECHO_CALL,
      '{"text":"","toolCalls":[{"name":"","args":5}]}',
      say({ toolCalls: [{ name: 'demo.echo', args: { text: 'x' } }, { name: 'demo.note_add', args: { text: 'y' } }] }),
    ]
    for (const content of contents) {
      const { provider } = setup([content])
      const out = await ask(provider)
      expect(normalizeResponse(out)).toEqual(out)
    }
  })

  it('a call the model garbled becomes a request nothing can match (so it is refused and recorded) instead of ending the run', async () => {
    const { provider } = setup(['{"text":"","toolCalls":[{"args":{"text":"x"}}]}'])
    expect((await ask(provider)).toolCalls).toEqual([{ name: '(unnamed)', args: { text: 'x' } }])
  })
})

describe('malformed model output', () => {
  it.each([
    ['an empty reply', { content: '' }],
    ['prose instead of JSON', 'Sure, I will echo hello.'],
    ['JSON cut off half way', '{"text":"abc'],
    ['a JSON array', '[]'],
    ['JSON in a markdown fence', '```json\n{"text":"a","toolCalls":[]}\n```'],
    ['an object without text', '{"toolCalls":[]}'],
    ['too many tool calls', JSON.stringify({ text: '', toolCalls: Array.from({ length: MAX_TOOL_CALLS + 1 }, () => ({ name: 'demo.echo', args: {} })) })],
  ])('%s is a ReplyError and is never returned as an answer', async (_label, reply) => {
    const { provider } = setup([reply])
    await expect(ask(provider)).rejects.toBeInstanceOf(ReplyError)
  })
})

describe('when Ollama itself fails', () => {
  it.each([
    ['answers with an HTTP 500', { status: 500 }, /localhost:11434/],
    ['cannot be reached', { throws: new TypeError('fetch failed') }, /localhost:11434/],
    ['sends a body that is not JSON', { unreadable: true }, /unreadable/],
    ['does not have the model (404)', { status: 404 }, /ollama pull/],
    ['runs out of reply budget before it answers', { content: '', thinking: 'used everything', doneReason: 'length' }, /ran out of reply budget/],
  ])("%s: the client's own readable error comes through and nothing is returned", async (_label, reply, message) => {
    const { provider } = setup([reply])
    const error = await ask(provider).catch((e) => e)
    expect(error).toBeInstanceOf(AiError)
    expect(error.message).toMatch(message)
  })
})

describe('abort', () => {
  it('an already aborted signal stops before anything is sent: not the chat request and not even the installed-model lookup', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    // A spy, not the fake wire: the fake refuses an aborted request without recording it, so only a spy can show that nothing was attempted.
    const fetchImpl = vi.fn()
    const provider = createOllamaProvider({ fetchImpl })
    await expect(ask(provider, { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('aborting a request in flight ends it as an abort, not as "Ollama is down"', async () => {
    const ctrl = new AbortController()
    const { wire, provider } = setup([{ hang: true }])
    const pending = ask(provider, { signal: ctrl.signal }).catch((e) => e)
    await wire.waitForChat(1)
    ctrl.abort()
    const error = await pending
    expect(error).toMatchObject({ name: 'AbortError' })
    expect(error).not.toBeInstanceOf(AiError)
  })
})

describe('prompt-size protection', () => {
  it("leaves room in the window for the longest reply: the prompt budget plus the reply budget (with the model's reasoning allowance) fits the 8192-token window", () => {
    const longestReply = MAX_REPLY_TOKENS + (profileFor('gpt-oss:20b').reasoningTokens ?? 0)
    expect(MAX_PROMPT_TOKENS + longestReply).toBeLessThanOrEqual(CONTEXT_TOKENS)
    expect(CONTEXT_TOKENS).toBe(8192)
  })

  const withUserText = (n) => ({ messages: [MESSAGES[0], { role: 'user', content: 'x'.repeat(n) }], tools: TOOLS })
  const chars = (input) => encodeConversation(input.messages, input.tools).reduce((sum, m) => sum + m.content.length, 0)
  const size = (input) => estimateTokens(encodeConversation(input.messages, input.tools))

  it('refuses a prompt that would not fit the window before sending anything (Ollama would silently drop its start, which holds the protocol)', async () => {
    const { wire, provider } = setup([say({ text: 'unused' })])
    const error = await provider.chat(withUserText(MAX_PROMPT_TOKENS * 3 + 1000)).catch((e) => e)
    expect(error).toBeInstanceOf(AiError)
    expect(error.message).toMatch(/too long/)
    expect(wire.calls).toHaveLength(0)
  })

  it('says how big the prompt was and what the limit is', async () => {
    const { provider } = setup([say({ text: 'unused' })])
    const error = await provider.chat(withUserText(MAX_PROMPT_TOKENS * 3 + 1000)).catch((e) => e)
    expect(error.message).toMatch(/about \d+ tokens/)
    expect(error.message).toContain(String(MAX_PROMPT_TOKENS))
  })

  it('counts the tool list and the whole history, not just the last message', async () => {
    const { wire, provider } = setup([say({ text: 'unused' })])
    const hugeTool = { name: 'demo.echo', description: 'e'.repeat(MAX_PROMPT_TOKENS * 3 + 100), params: PARAMS }
    await expect(provider.chat({ messages: MESSAGES, tools: [hugeTool] })).rejects.toThrow(/too long/)
    const history = Array.from({ length: 200 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'y'.repeat(300) }))
    await expect(provider.chat({ messages: [MESSAGES[0], ...history], tools: TOOLS })).rejects.toThrow(/too long/)
    expect(wire.calls).toHaveLength(0)
  })

  it('allows exactly the limit and refuses one estimated token more', async () => {
    const { wire, provider } = setup([say({ text: 'fits' })])
    const n = MAX_PROMPT_TOKENS * 3 - chars(withUserText(0))
    expect(size(withUserText(n))).toBe(MAX_PROMPT_TOKENS)
    await expect(provider.chat(withUserText(n))).resolves.toMatchObject({ text: 'fits' })
    expect(size(withUserText(n + 1))).toBe(MAX_PROMPT_TOKENS + 1)
    await expect(provider.chat(withUserText(n + 1))).rejects.toThrow(/too long/)
    expect(wire.calls).toHaveLength(1)
  })
})
