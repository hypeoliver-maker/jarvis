import { AiError, chat } from './ollama.js'
import { decodeReply, encodeConversation, estimateTokens, structuredSchema } from './structuredProtocol.js'

// The Ollama provider for the kernel's model port (src/kernel/model.js: `{ id, locality, chat({ messages, tools, signal }) }`).
// It sits OUTSIDE the kernel and is a thin adapter: the kernel's plain-data conversation goes through the structured-JSON codec, the existing
// Ollama client (`chat()`, unchanged) does the HTTP with its readable errors, model choice and gpt-oss profile, and the reply is decoded
// back into tool-call REQUESTS. Nothing here can run a tool, and nothing here can be handed one: it is configured with plain settings only
// (a fetch function and a model name), it imports no kernel code (a test checks that), and the kernel gives it copies of data - never a
// handler, a permission, the policy or the audit log. Hidden reasoning stays inside `chat()`; only `text` and tool calls come back.

/** The most prompt (estimated tokens) sent in one request: the terminal's own budget (terminal/ai.js PROMPT_BUDGET) inside the 8192-token window. */
export const MAX_PROMPT_TOKENS = 6_200

const SETTINGS = ['fetchImpl', 'model']

/**
 * @param {{ fetchImpl?: Function, model?: string }} [config] `fetchImpl` replaces the network (tests, the proof runner); `model` skips the
 *   installed-model lookup. Anything else is refused: a provider is never configured with tools, handlers, permissions or kernel objects.
 * @returns {{ id: 'ollama', locality: 'local', chat: Function }} a kernel model provider
 */
export function createOllamaProvider(config = {}) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) throw new TypeError('createOllamaProvider: the configuration must be an object')
  for (const key of Object.keys(config)) {
    if (!SETTINGS.includes(key)) throw new TypeError(`createOllamaProvider: unknown setting "${key}" (only ${SETTINGS.join(' and ')}: a provider is configured with plain settings, never with tools, permissions or anything of the kernel)`)
  }
  const { fetchImpl, model } = config
  if (fetchImpl !== undefined && typeof fetchImpl !== 'function') throw new TypeError('createOllamaProvider: fetchImpl must be a function')
  if (model !== undefined && (typeof model !== 'string' || !model)) throw new TypeError('createOllamaProvider: model must be a model name')

  async function chatTurn({ messages, tools, signal } = {}) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError')
    const encoded = encodeConversation(messages, tools)
    // Ollama silently drops the START of a prompt that outgrows its window, and the start holds the protocol: refuse instead of sending.
    const size = estimateTokens(encoded)
    if (size > MAX_PROMPT_TOKENS) throw new AiError(`The request is too long for the model's window (about ${size} tokens; the limit is ${MAX_PROMPT_TOKENS}). Nothing was sent.`)
    return decodeReply(await chat(encoded, { fetchImpl, model, signal, format: structuredSchema(tools) }))
  }

  return Object.freeze({ id: 'ollama', locality: 'local', chat: chatTurn })
}
