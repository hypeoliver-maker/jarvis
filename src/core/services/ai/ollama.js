import { platform } from '../../../platform/index.js'
import { chooseModel, DEFAULT_MODEL, profileFor } from '../../config/ai.js'

// Client for the user's local Ollama (default http://localhost:11434) - the brain behind the terminal's free-form questions.
// Everything goes through platform.http, so it works in the browser (Vite proxy) and in the desktop app (main process).
// Which model, and any per-model quirks, are data in config/ai.js - this file names no model.

export class AiError extends Error {}

const DOWN = 'Ollama did not answer on localhost:11434. Start it (`ollama serve`) and try again.'
const NO_MODEL = `No model installed. Run \`ollama pull ${DEFAULT_MODEL}\`.`
let cached = null
export const resetModel = () => (cached = null)

// Inference settings. Ollama otherwise picks its own context window (4096 here) and drops the START of a longer prompt without a word, which
// for us is the instructions; asking for the model's own 8192 makes the limit explicit. Temperature 0 because these are factual answers about
// someone's money: the same question should give the same answer. The reply is capped so a rambling answer cannot take a minute, and the model
// stays loaded for 10 minutes so a follow-up does not pay the load time again (it holds the model's memory meanwhile: ~5 GB for llama3, ~13 GB for gpt-oss:20b).
export const CONTEXT_TOKENS = 8192
export const MAX_REPLY_TOKENS = 500
const BASE_OPTIONS = { temperature: 0, num_ctx: CONTEXT_TOKENS, num_predict: MAX_REPLY_TOKENS, seed: 7 }
const KEEP_ALIVE = '10m'

/** Sends the request and maps a failure to a readable AiError, whether the answer will be read whole or as a stream. */
async function open(path, init, { signal, fetchImpl }) {
  let res
  try {
    res = await fetchImpl(platform.http.url('ollama', path), { ...init, signal })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new AiError(DOWN)
  }
  if (res.status >= 500) throw new AiError(DOWN)
  if (res.status === 404) throw new AiError(NO_MODEL)
  if (!res.ok) throw new AiError(`Ollama error ${res.status}.`)
  return res
}

async function call(path, init, o) {
  const res = await open(path, init, o)
  try {
    return await res.json()
  } catch {
    throw new AiError('Ollama sent an unreadable answer.')
  }
}

/** Reads Ollama's streamed /api/chat answer (one JSON object per line), calling onToken(text so far) as the reply is written. The
 * model's reasoning arrives in a separate field and is not shown. Returns the last object (it carries done_reason and the timings). */
async function readStream(res, onToken, signal) {
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  let text = ''
  let last = {}
  const take = (line) => {
    if (!line.trim()) return
    let j
    try {
      j = JSON.parse(line)
    } catch {
      throw new AiError('Ollama sent an unreadable answer.')
    }
    if (j.error) throw new AiError(`Ollama error: ${String(j.error).slice(0, 200)}`)
    last = j
    const delta = j.message?.content
    if (delta) {
      text += delta
      onToken(text)
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffered += decoder.decode(value, { stream: true })
      const lines = buffered.split('\n')
      buffered = lines.pop()
      lines.forEach(take)
    }
    take(buffered)
  } catch (e) {
    if (e instanceof AiError || signal?.aborted) throw e
    throw new AiError(DOWN)
  }
  return { ...last, message: { ...last.message, content: text } }
}

const defaults = (o = {}) => ({ signal: o.signal, fetchImpl: o.fetchImpl ?? ((...a) => platform.http.fetch(...a)) })

/** The installed model to use: the first of config/ai.js MODEL_PREFERENCE that is installed, otherwise the first installed model. */
export async function pickModel(opts) {
  if (cached) return cached
  const { models = [] } = await call('/tags', {}, defaults(opts))
  cached = chooseModel(models.map((m) => m.name))
  if (!cached) throw new AiError(NO_MODEL)
  return cached
}

/**
 * Loads the model into memory ahead of the first question, so nobody waits for it (~15 s for gpt-oss:20b). Silent: this is an
 * optimisation, so a dead Ollama or a missing model is left for the first real question to report. Same num_ctx as every real call -
 * a different context size would make Ollama unload and reload the model.
 * @returns {Promise<string|null>} the model that was loaded, or null when it could not be
 */
export async function warmModel(opts = {}) {
  try {
    const model = opts.model ?? (await pickModel(opts))
    const profile = profileFor(model)
    const body = JSON.stringify({ model, messages: [], stream: false, keep_alive: profile.keepAlive ?? KEEP_ALIVE, ...profile.request, options: { num_ctx: CONTEXT_TOKENS } })
    await call('/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, defaults(opts))
    return model
  } catch {
    return null
  }
}

/** True when `format` is the structured tool protocol's schema (a `toolCalls` property): the terminal's own schemas never have one. */
const asksForToolCalls = (format) => Boolean(format?.properties && typeof format.properties === 'object' && 'toolCalls' in format.properties)

/** A tool call's arguments as a plain object: Ollama sends an object, some servers a JSON string; anything unreadable is "no arguments". */
function argumentsOf(raw) {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return {}
    }
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

/**
 * gpt-oss sometimes makes a NATIVE tool call (Ollama returns it in `message.tool_calls` with empty `content`) although no `tools` were sent.
 * For a request that asked for the structured protocol, the FIRST such call is re-expressed as that protocol's JSON, `{ text, toolCalls }`
 * with only a name and arguments, so the codec and the kernel's gate treat it like any other request. The gate still decides whether it
 * may run; a name nothing matches is refused and recorded there. No tool calls (or an empty list) gives '', unchanged.
 */
function nativeToolCallAsProtocol(toolCalls) {
  if (!Array.isArray(toolCalls) || !toolCalls.length) return ''
  const fn = toolCalls[0]?.function
  return JSON.stringify({ text: '', toolCalls: [{ name: String(fn?.name ?? ''), args: argumentsOf(fn?.arguments) }] })
}

/**
 * @param {{role: 'system'|'user'|'assistant', content: string}[]} messages
 * @param {{ model?: string, format?: object, options?: object, signal?: AbortSignal, fetchImpl?: Function, onToken?: (textSoFar: string) => void }} [opts]
 *        `format` = a JSON schema: the reply is then constrained to it (structured output)
 *        `onToken` = ask for the answer as a stream: called with the whole reply so far each time it grows (the returned text is the same)
 * @returns {Promise<string>} the model's reply
 */
export async function chat(messages, opts = {}) {
  const o = defaults(opts)
  const model = opts.model ?? (await pickModel(opts))
  const profile = profileFor(model)
  const options = { ...BASE_OPTIONS, ...opts.options }
  if (profile.reasoningTokens) options.num_predict += profile.reasoningTokens
  try {
    const streaming = typeof opts.onToken === 'function'
    const body = JSON.stringify({ model, messages, stream: streaming, keep_alive: profile.keepAlive ?? KEEP_ALIVE, ...profile.request, ...(opts.format && { format: opts.format }), options })
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, ...(streaming && { stream: true }) }
    const data = streaming ? await readStream(await open('/chat', init, o), opts.onToken, opts.signal) : await call('/chat', init, o)
    let text = String(data.message?.content ?? '').trim()
    if (!text && asksForToolCalls(opts.format)) text = nativeToolCallAsProtocol(data.message?.tool_calls)
    // A reasoning model that spends its whole budget thinking returns an empty answer: say so instead of showing nothing.
    if (!text && data.done_reason === 'length') throw new AiError('The model ran out of reply budget before it answered. Try the question again.')
    return text
  } catch (e) {
    if (e instanceof AiError) resetModel() // maybe the model was removed - look again next time
    throw e
  }
}
