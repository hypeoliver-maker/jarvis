import { beforeEach, describe, expect, it, vi } from 'vitest'
import { profileFor } from '../../config/ai.js'
import { AiError, chat, pickModel, resetModel, warmModel } from './ollama.js'
import { decodeReply, UNNAMED } from './structuredProtocol.js'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const fetchOk = (tags = ['mistral:latest', 'llama3:latest'], reply = ' Hej! ') =>
  vi.fn(async (url) => (String(url).endsWith('/tags') ? json({ models: tags.map((name) => ({ name })) }) : json({ message: { role: 'assistant', content: reply } })))

beforeEach(resetModel)

describe('pickModel', () => {
  it('prefers gpt-oss:20b, then a Llama 3 variant, else the first model, and remembers the answer', async () => {
    const f = fetchOk(['llama3:latest', 'gpt-oss:20b'])
    expect(await pickModel({ fetchImpl: f })).toBe('gpt-oss:20b')
    await pickModel({ fetchImpl: f })
    expect(f).toHaveBeenCalledTimes(1)
    resetModel()
    expect(await pickModel({ fetchImpl: fetchOk() })).toBe('llama3:latest')
    resetModel()
    expect(await pickModel({ fetchImpl: fetchOk(['gemma:2b']) })).toBe('gemma:2b')
  })

  it('says what to do when nothing is installed (the default model from config)', async () => {
    await expect(pickModel({ fetchImpl: fetchOk([]) })).rejects.toThrow(/ollama pull gpt-oss:20b/)
  })
})

describe('chat', () => {
  it('posts the conversation to /api/chat (no streaming) and returns the trimmed reply', async () => {
    const f = fetchOk()
    const messages = [{ role: 'user', content: 'hi' }]
    expect(await chat(messages, { fetchImpl: f })).toBe('Hej!')
    const [url, init] = f.mock.calls.at(-1)
    expect(url).toBe('http://127.0.0.1:11434/api/chat')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toMatchObject({ model: 'llama3:latest', messages, stream: false })
  })

  it('goes through the same client for gpt-oss: default pick, /api/chat, and its reasoning profile', async () => {
    const f = fetchOk(['llama3:latest', 'gpt-oss:20b'])
    expect(await chat([{ role: 'user', content: 'hi' }], { fetchImpl: f })).toBe('Hej!')
    const [url, init] = f.mock.calls.at(-1)
    expect(url).toBe('http://127.0.0.1:11434/api/chat')
    expect(JSON.parse(init.body)).toMatchObject({ model: 'gpt-oss:20b', stream: false, think: 'low' })
  })

  it('does not send `think` to a model without a reasoning profile (Ollama rejects it for Llama)', async () => {
    const f = fetchOk()
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: f })
    expect(JSON.parse(f.mock.calls.at(-1)[1].body)).not.toHaveProperty('think')
  })

  it('reports an empty answer from a model that ran out of budget instead of returning nothing', async () => {
    const spent = vi.fn(async () => json({ message: { role: 'assistant', content: '', thinking: 'hmm' }, done_reason: 'length' }))
    await expect(chat([{ role: 'user', content: 'x' }], { fetchImpl: spent, model: 'gpt-oss:20b' })).rejects.toThrow(/ran out of reply budget/)
    const quiet = vi.fn(async () => json({ message: { role: 'assistant', content: '' }, done_reason: 'stop' }))
    expect(await chat([{ role: 'user', content: 'x' }], { fetchImpl: quiet, model: 'llama3' })).toBe('')
  })

  it('uses an explicit model without looking one up', async () => {
    const f = fetchOk()
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: f, model: 'llama3.1' })
    expect(f).toHaveBeenCalledTimes(1)
    expect(JSON.parse(f.mock.calls[0][1].body).model).toBe('llama3.1')
  })

  it('turns a dead Ollama, a proxy 500 and a missing model into readable errors', async () => {
    const down = vi.fn(async () => { throw new TypeError('fetch failed') })
    await expect(chat([], { fetchImpl: down })).rejects.toThrow(/localhost:11434/)
    await expect(chat([], { fetchImpl: async () => new Response('', { status: 500 }) })).rejects.toBeInstanceOf(AiError)
    const gone = vi.fn(async (url) => (String(url).endsWith('/tags') ? json({ models: [{ name: 'llama3' }] }) : new Response('', { status: 404 })))
    await expect(chat([], { fetchImpl: gone })).rejects.toThrow(/ollama pull/)
  })

  it('lets an abort through as an abort, not as "Ollama is down"', async () => {
    const ctrl = new AbortController()
    const f = vi.fn(async () => { ctrl.abort(); throw new DOMException('aborted', 'AbortError') })
    await expect(chat([], { fetchImpl: f, model: 'llama3', signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

// gpt-oss sometimes answers the structured protocol with a NATIVE tool call even though no `tools` were sent: Ollama then returns empty
// `content` and the call in `message.tool_calls`. For a request that asks for the structured protocol (a `format` with a `toolCalls`
// property) that call is re-expressed as the protocol's own JSON, so decodeReply and the kernel's gate see it like any other request.
// Every other caller (the terminal's planner and answer calls) is unchanged.
describe('chat: a native tool call in place of the structured reply', () => {
  const PROTOCOL = { type: 'object', properties: { text: { type: 'string' }, toolCalls: { type: 'array' } }, required: ['text', 'toolCalls'] }
  const OTHER_SCHEMA = { type: 'object', properties: { intent: { type: 'string' } }, required: ['intent'] }
  const wire = (message, doneReason = 'stop') => vi.fn(async (url) => (String(url).endsWith('/tags') ? json({ models: [{ name: 'gpt-oss:20b' }] }) : json({ message: { role: 'assistant', ...message }, done_reason: doneReason })))
  const call = (name, args) => ({ function: { name, arguments: args } })
  const ask = (message, format = PROTOCOL, doneReason) => chat([{ role: 'user', content: 'q' }], { fetchImpl: wire(message, doneReason), format })

  it('turns empty content plus a tool call into the protocol JSON the decoder expects', async () => {
    const reply = await ask({ content: '', thinking: 'x', tool_calls: [call('memory.search', { query: 'colour' })] })
    expect(JSON.parse(reply)).toEqual({ text: '', toolCalls: [{ name: 'memory.search', args: { query: 'colour' } }] })
    expect(decodeReply(reply)).toEqual({ text: '', toolCalls: [{ name: 'memory.search', args: { query: 'colour' } }], finish: 'tool_calls' })
  })

  it('does the same for whitespace-only content', async () => {
    const reply = await ask({ content: ' \n ', tool_calls: [call('memory.search', { query: 'a' })] })
    expect(JSON.parse(reply).toolCalls).toEqual([{ name: 'memory.search', args: { query: 'a' } }])
  })

  it('uses only the first tool call when there are several', async () => {
    const reply = await ask({ content: '', tool_calls: [call('memory.search', { query: 'a' }), call('memory.forget', { ref: 'x@1' })] })
    expect(JSON.parse(reply).toolCalls).toEqual([{ name: 'memory.search', args: { query: 'a' } }])
  })

  it('reads arguments that arrive as a JSON string, and treats anything unreadable as no arguments', async () => {
    expect(JSON.parse(await ask({ content: '', tool_calls: [call('memory.search', '{"query":"a"}')] })).toolCalls[0].args).toEqual({ query: 'a' })
    expect(JSON.parse(await ask({ content: '', tool_calls: [call('memory.search', 'not json')] })).toolCalls[0].args).toEqual({})
    expect(JSON.parse(await ask({ content: '', tool_calls: [call('memory.search', 42)] })).toolCalls[0].args).toEqual({})
    expect(JSON.parse(await ask({ content: '', tool_calls: [call('memory.search', ['x'])] })).toolCalls[0].args).toEqual({})
    expect(JSON.parse(await ask({ content: '', tool_calls: [call('memory.search', undefined)] })).toolCalls[0].args).toEqual({})
  })

  it('a call with no name still becomes a request (an unnamed one, which the gate refuses and records), not a silent empty reply', async () => {
    const reply = await ask({ content: '', tool_calls: [{}] })
    expect(decodeReply(reply).toolCalls).toEqual([{ name: UNNAMED, args: {} }])
  })

  it('visible content always wins: nothing is translated when the model also wrote an answer', async () => {
    const reply = await ask({ content: ' {"text":"hi","toolCalls":[]} ', tool_calls: [call('memory.search', { query: 'a' })] })
    expect(reply).toBe('{"text":"hi","toolCalls":[]}')
  })

  it('empty content with no tool calls (or an empty list) is still an empty reply, for the caller to refuse', async () => {
    expect(await ask({ content: '' })).toBe('')
    expect(await ask({ content: '', tool_calls: [] })).toBe('')
  })

  it('an out-of-budget empty reply is still reported as such, tool calls or not', async () => {
    await expect(ask({ content: '' }, PROTOCOL, 'length')).rejects.toThrow(/ran out of reply budget/)
  })

  it('does not translate for a caller that did not ask for the structured protocol (no format, or another schema)', async () => {
    const message = { content: '', tool_calls: [call('memory.search', { query: 'a' })] }
    expect(await chat([{ role: 'user', content: 'q' }], { fetchImpl: wire(message) })).toBe('')
    expect(await ask(message, OTHER_SCHEMA)).toBe('')
  })

  it('never lets a tool call carry anything but a name and arguments into the reply', async () => {
    const reply = await ask({ content: '', tool_calls: [{ id: 'call_1', type: 'function', index: 0, function: { index: 0, name: 'memory.search', arguments: { query: 'a' } } }] })
    expect(Object.keys(JSON.parse(reply)).sort()).toEqual(['text', 'toolCalls'])
    expect(Object.keys(JSON.parse(reply).toolCalls[0]).sort()).toEqual(['args', 'name'])
  })
})

describe('inference settings', () => {
  const sent = async (opts) => {
    const f = fetchOk()
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: f, ...opts })
    return JSON.parse(f.mock.calls.at(-1)[1].body)
  }

  it('asks for a defined context window, a capped reply, and no randomness', async () => {
    const body = await sent()
    expect(body.options).toMatchObject({ temperature: 0, num_ctx: 8192, num_predict: 500 })
    expect(body.keep_alive).toBe('10m')
    expect(body.format).toBeUndefined()
  })

  it('gives a reasoning model extra reply budget on top of any cap (its thinking is counted against num_predict)', async () => {
    const f = fetchOk()
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: f, model: 'gpt-oss:20b' })
    expect(JSON.parse(f.mock.calls.at(-1)[1].body).options.num_predict).toBe(500 + profileFor('gpt-oss:20b').reasoningTokens)
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: f, model: 'gpt-oss:20b', options: { num_predict: 300 } })
    expect(JSON.parse(f.mock.calls.at(-1)[1].body).options.num_predict).toBe(300 + profileFor('gpt-oss:20b').reasoningTokens)
  })

  it('passes a JSON schema through as structured output, and lets a call override an option', async () => {
    const schema = { type: 'object', properties: { a: { type: 'string' } } }
    const body = await sent({ format: schema, options: { num_predict: 300 } })
    expect(body.format).toEqual(schema)
    expect(body.options).toMatchObject({ num_predict: 300, num_ctx: 8192, temperature: 0 })
  })
})

// Ollama's streamed /api/chat: one JSON object per line. `pieces` are the raw network chunks, so a line can be split anywhere.
const streamOf = (pieces) => new Response(new ReadableStream({ start(c) { pieces.forEach((p) => c.enqueue(new TextEncoder().encode(p))); c.close() } }))
const ndjson = (...objs) => objs.map((o) => JSON.stringify(o) + '\n').join('')
const tagsOr = (streamed) => vi.fn(async (url, init) => (String(url).endsWith('/tags') ? json({ models: [{ name: 'gpt-oss:20b' }] }) : streamed(url, init)))

describe('chat: streaming', () => {
  it('asks Ollama for a stream, and calls onToken with the reply so far each time it grows (a line may be split across chunks)', async () => {
    const wire = ndjson({ message: { thinking: 'hmm' } }, { message: { content: 'Net ' } }, { message: { content: 'worth ' } }, { message: { content: 'is 5.' } }, { done: true, done_reason: 'stop', message: { content: '' } })
    const cut = 17 // in the middle of the first content line
    const f = tagsOr(async () => streamOf([wire.slice(0, cut), wire.slice(cut, 90), wire.slice(90)]))
    const seen = []
    const text = await chat([{ role: 'user', content: 'x' }], { fetchImpl: f, onToken: (t) => seen.push(t) })
    expect(text).toBe('Net worth is 5.')
    expect(seen).toEqual(['Net ', 'Net worth ', 'Net worth is 5.']) // the reasoning is not shown
    const [, init] = f.mock.calls.at(-1)
    expect(JSON.parse(init.body)).toMatchObject({ stream: true, model: 'gpt-oss:20b', think: 'low' })
    expect(init.stream).toBe(true) // the flag the desktop bridge reads to relay the body piece by piece
  })

  it('does not stream unless asked: no onToken means one whole answer, as before', async () => {
    const f = fetchOk()
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: f })
    expect(JSON.parse(f.mock.calls.at(-1)[1].body).stream).toBe(false)
    expect(f.mock.calls.at(-1)[1].stream).toBeUndefined()
  })

  it('fails the same readable ways as a whole answer: dead Ollama, missing model, an error line, an out-of-budget empty reply', async () => {
    const seen = () => {}
    await expect(chat([], { fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed') }), onToken: seen })).rejects.toThrow(/localhost:11434/)
    const gone = vi.fn(async (url) => (String(url).endsWith('/tags') ? json({ models: [{ name: 'llama3' }] }) : new Response('', { status: 404 })))
    await expect(chat([], { fetchImpl: gone, onToken: seen })).rejects.toThrow(/ollama pull/)
    await expect(chat([], { fetchImpl: tagsOr(async () => streamOf([ndjson({ error: 'model requires more system memory' })])), onToken: seen })).rejects.toThrow(/more system memory/)
    await expect(chat([], { fetchImpl: tagsOr(async () => streamOf([ndjson({ message: { thinking: 'x' } }, { done: true, done_reason: 'length', message: { content: '' } })])), onToken: seen })).rejects.toThrow(/ran out of reply budget/)
  })

  it('a stream that dies half way reads as "Ollama is down", and an abort stays an abort', async () => {
    const broken = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(ndjson({ message: { content: 'ab' } }))); c.error(new TypeError('network error')) } }))
    await expect(chat([], { fetchImpl: tagsOr(async () => broken), onToken: () => {} })).rejects.toThrow(/localhost:11434/)
    const ctrl = new AbortController()
    const aborted = new Response(new ReadableStream({ start(c) { ctrl.abort(); c.error(new DOMException('aborted', 'AbortError')) } }))
    await expect(chat([], { fetchImpl: tagsOr(async () => aborted), onToken: () => {}, signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('warmModel and keep-alive', () => {
  it('loads the model ahead of the first question: empty messages, the same context size as every real call, the profile keep-alive', async () => {
    const f = fetchOk(['gpt-oss:20b', 'llama3:latest'], '')
    expect(await warmModel({ fetchImpl: f })).toBe('gpt-oss:20b')
    const body = JSON.parse(f.mock.calls.at(-1)[1].body)
    expect(body).toMatchObject({ model: 'gpt-oss:20b', messages: [], stream: false, keep_alive: '30m', think: 'low', options: { num_ctx: 8192 } })
    expect(f.mock.calls.at(-1)[0]).toBe('http://127.0.0.1:11434/api/chat')
  })

  it('is silent when it cannot: a dead Ollama or no model is for the first real question to report', async () => {
    expect(await warmModel({ fetchImpl: vi.fn(async () => { throw new TypeError('fetch failed') }) })).toBeNull()
    expect(await warmModel({ fetchImpl: fetchOk([]) })).toBeNull()
  })

  it('real questions keep gpt-oss loaded for 30 minutes and Llama for the default 10', async () => {
    const big = fetchOk(['gpt-oss:20b'])
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: big })
    expect(JSON.parse(big.mock.calls.at(-1)[1].body).keep_alive).toBe('30m')
    resetModel()
    const small = fetchOk(['llama3:latest'])
    await chat([{ role: 'user', content: 'x' }], { fetchImpl: small })
    expect(JSON.parse(small.mock.calls.at(-1)[1].body).keep_alive).toBe('10m')
  })
})
