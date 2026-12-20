import { canonical, isPlainObject } from './schema.js'

// The model port. It belongs to the kernel (Kernel Decision #3): the kernel defines what a run needs from ANY engine, and providers
// (adapters for a local or a cloud model, or a scripted one in tests) implement it from outside. The kernel names no vendor and trusts
// nothing about a provider beyond this shape; everything a provider returns is normalized here before the loop looks at it, and the
// call ids the loop uses are assigned by the kernel, never by the provider.
//
// A model can only ever answer with text and REQUESTS to call tools. What happens to a request is decided elsewhere (the action gate).

/**
 * @typedef {Object} ChatMessage
 * @property {'system'|'user'|'assistant'|'tool'} role
 * @property {string} content
 * @property {string} [origin]  user messages: where the input came from
 * @property {{ id: string, name: string, args: any }[]} [toolCalls]  assistant messages: the calls it made, with KERNEL-assigned ids
 * @property {string} [callId]  tool messages: the call this answers
 * @property {string} [name]    tool messages: the tool that was called
 *
 * @typedef {Object} ToolDescription  what a model is told about a tool: never its authority level, never its handler
 * @property {string} name
 * @property {string} description
 * @property {object} params  JSON-Schema subset
 *
 * @typedef {Object} ChatRequest
 * @property {ChatMessage[]} messages  a private copy: changing it changes nothing in the kernel
 * @property {ToolDescription[]} tools
 * @property {AbortSignal} [signal]
 *
 * @typedef {Object} ChatResponse
 * @property {string} [text]
 * @property {{ name: string, args?: any }[]} [toolCalls]  requests, nothing more; any id the provider adds is ignored
 * @property {string} [finish]
 *
 * @typedef {Object} ModelProvider
 * @property {string} id
 * @property {'local'|'cloud'} [locality]  informational in Phase 1 (egress rules arrive with the first cloud adapter)
 * @property {(request: ChatRequest) => Promise<ChatResponse>} chat
 */

export class ProviderError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ProviderError'
    this.code = code
  }
}

export function assertProvider(provider) {
  if (!provider || typeof provider !== 'object' || typeof provider.id !== 'string' || !provider.id) throw new TypeError('a model provider needs a non-empty id')
  if (typeof provider.chat !== 'function') throw new TypeError('a model provider needs a chat() function')
}

/**
 * Turns whatever a provider answered into `{ text, toolCalls: [{ name, args }], finish }`, a fresh copy holding nothing else.
 * Throws ProviderError('provider_contract') when the answer is not in the port's shape.
 */
export function normalizeResponse(response) {
  const bad = (message) => {
    throw new ProviderError('provider_contract', message)
  }
  if (!isPlainObject(response)) bad('the provider must answer with an object')
  const { text = '', toolCalls = [], finish = 'stop' } = response
  if (typeof text !== 'string') bad('text must be a string')
  if (typeof finish !== 'string') bad('finish must be a string')
  if (!Array.isArray(toolCalls)) bad('toolCalls must be an array')
  const calls = toolCalls.map((call, i) => {
    if (!isPlainObject(call) || typeof call.name !== 'string' || !call.name) bad(`toolCalls[${i}] needs a name`)
    let args
    try {
      args = JSON.parse(canonical(call.args === undefined ? {} : call.args))
    } catch (e) {
      bad(`toolCalls[${i}].args: ${e.message}`)
    }
    return { name: call.name, args }
  })
  return { text, toolCalls: calls, finish }
}
