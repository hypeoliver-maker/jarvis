import { describe, expect, it } from 'vitest'
import { assertProvider, normalizeResponse, ProviderError } from './model.js'

// The model port belongs to the kernel (Kernel Decision #3): a provider is anything with an id and a chat() that answers in the shape
// below, and the kernel trusts nothing else about it. The breaks these tests catch: an adapter's quirks leaking into the loop, and a
// provider-chosen call id or extra field surviving into what the kernel acts on.
describe('assertProvider', () => {
  it('accepts an object with an id and a chat function', () => {
    expect(() => assertProvider({ id: 'any-engine', chat: async () => ({}) })).not.toThrow()
  })

  it.each([
    ['nothing', undefined],
    ['a string', 'ollama'],
    ['no id', { chat: () => {} }],
    ['an empty id', { id: '', chat: () => {} }],
    ['no chat', { id: 'x' }],
    ['a chat that is not a function', { id: 'x', chat: 'yes' }],
  ])('refuses %s', (_label, provider) => {
    expect(() => assertProvider(provider)).toThrow(TypeError)
  })
})

describe('normalizeResponse', () => {
  it('fills the defaults of a text-only answer', () => {
    expect(normalizeResponse({ text: 'hello' })).toEqual({ text: 'hello', toolCalls: [], finish: 'stop' })
    expect(normalizeResponse({})).toEqual({ text: '', toolCalls: [], finish: 'stop' })
  })

  it('keeps only name and args of a tool call: a provider-chosen id or extra field does not survive', () => {
    const r = normalizeResponse({ text: 'x', finish: 'tool_calls', toolCalls: [{ id: 'provider-7', name: 'notes.read', args: { id: 'n1' }, approved: true }] })
    expect(r).toEqual({ text: 'x', finish: 'tool_calls', toolCalls: [{ name: 'notes.read', args: { id: 'n1' } }] })
  })

  it('treats missing args as an empty object and passes any other JSON value on for the gate to judge', () => {
    const r = normalizeResponse({ toolCalls: [{ name: 'a.b' }, { name: 'a.c', args: 'oops' }, { name: 'a.d', args: null }] })
    expect(r.toolCalls.map((c) => c.args)).toEqual([{}, 'oops', null])
  })

  it('returns a copy: changing the provider\'s object afterwards changes nothing', () => {
    const original = { toolCalls: [{ name: 'a.b', args: { deep: { n: 1 } } }] }
    const r = normalizeResponse(original)
    original.toolCalls[0].args.deep.n = 2
    original.toolCalls.push({ name: 'a.c' })
    expect(r.toolCalls).toEqual([{ name: 'a.b', args: { deep: { n: 1 } } }])
  })

  it.each([
    ['null', null],
    ['a string', 'call notes.read'],
    ['an array', []],
    ['text that is not a string', { text: 42 }],
    ['toolCalls that is not an array', { toolCalls: { name: 'a.b' } }],
    ['a call that is not an object', { toolCalls: ['a.b'] }],
    ['a call with no name', { toolCalls: [{ args: {} }] }],
    ['a call with an empty name', { toolCalls: [{ name: '', args: {} }] }],
    ['a call with a non-string name', { toolCalls: [{ name: 7, args: {} }] }],
    ['args JSON cannot carry (a function)', { toolCalls: [{ name: 'a.b', args: { f: () => 1 } }] }],
    ['args JSON cannot carry (a cycle)', (() => { const a = {}; a.a = a; return { toolCalls: [{ name: 'a.b', args: a }] } })()],
    ['a finish reason that is not a string', { finish: 3 }],
  ])('refuses %s as a broken provider (provider_contract)', (_label, response) => {
    let error
    try {
      normalizeResponse(response)
    } catch (e) {
      error = e
    }
    expect(error).toBeInstanceOf(ProviderError)
    expect(error.code).toBe('provider_contract')
  })
})
