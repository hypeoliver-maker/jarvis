// A stand-in for the HTTP boundary between JARVIS and a local Ollama, for tests and offline runs: no network, no model. The reply shape
// follows Ollama's documented non-streaming /api/chat reply (message.content, message.thinking, done_reason and the count and duration
// fields) and what src/core/services/ai/ollama.js reads from it. The numbers are illustrative; real captured replies come with Phase 2.3.
//
//   const wire = fakeOllama({ replies: [modelSays({ text: 'hi' })] })
//   const provider = createOllamaProvider({ fetchImpl: wire.fetchImpl, model: 'gpt-oss:20b' })
//
// A reply is one of: a string (the assistant's message.content), { content, thinking?, doneReason? }, { status } (an HTTP error),
// { throws } (the request itself fails, like a dead network), { unreadable: true } (a 200 whose body is not JSON), { hang: true } (never
// answers until the caller aborts), or a function (body, index) => any of these. `replies` is an array (one per chat request) or a single function.

const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const aborted = () => new DOMException('aborted', 'AbortError')

const tag = (name) => ({ name, model: name, capabilities: /^gpt-oss/i.test(name) ? ['completion', 'tools', 'thinking'] : ['completion'] })

function chatReply({ content, thinking = 'Working out which tool, if any, the request needs.', doneReason = 'stop' }) {
  return json({
    model: 'gpt-oss:20b',
    created_at: '2026-09-25T00:00:00.000Z',
    message: { role: 'assistant', content, thinking },
    done: true,
    done_reason: doneReason,
    total_duration: 6_600_000_000,
    load_duration: 40_000_000,
    prompt_eval_count: 812,
    prompt_eval_duration: 900_000_000,
    eval_count: 96,
    eval_duration: 3_100_000_000,
  })
}

/** What a schema-constrained model puts in message.content under the structured-JSON protocol. */
export const modelSays = ({ text = '', toolCalls = [] } = {}) => JSON.stringify({ text, toolCalls })

/**
 * @param {{ models?: string[], replies?: any[] | Function }} [script]
 * @returns {{ fetchImpl: Function, calls: object[], chatCalls: object[], waitForChat: (n?: number) => Promise<void> }}
 *   `calls` = every request that was sent ({ method, path, body, signal }); `chatCalls` = the parsed bodies of POST /api/chat only
 */
export function fakeOllama({ models = ['gpt-oss:20b'], replies = [] } = {}) {
  const calls = []
  const chatCalls = []
  const waiting = []
  const queue = Array.isArray(replies) ? [...replies] : null
  let served = 0

  const respond = async (reply, signal) => {
    if (typeof reply === 'string') return chatReply({ content: reply })
    if (reply?.hang) {
      await new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(aborted()), { once: true }))
    }
    if (reply?.throws) throw reply.throws
    if (reply?.status) return new Response(reply.body ?? JSON.stringify({ error: 'simulated server error' }), { status: reply.status })
    if (reply?.unreadable) return new Response('this is not JSON', { status: 200 })
    if (reply && typeof reply.content === 'string') return chatReply(reply)
    throw new Error('fakeOllama: unusable scripted reply')
  }

  async function chat(body, signal) {
    chatCalls.push(body)
    for (const w of waiting.splice(0)) (chatCalls.length >= w.n ? w.resolve : () => waiting.push(w))()
    const index = served++
    let reply = queue ? queue.shift() : replies
    if (reply === undefined) throw new Error(`fakeOllama: no scripted reply left for chat request ${index + 1}`)
    if (typeof reply === 'function') reply = reply(body, index)
    return respond(reply, signal)
  }

  return {
    calls,
    chatCalls,
    /** Resolves once at least `n` chat requests have arrived (so a test can abort one that is in flight). */
    waitForChat: (n = 1) => (chatCalls.length >= n ? Promise.resolve() : new Promise((resolve) => waiting.push({ n, resolve }))),
    async fetchImpl(url, init = {}) {
      const signal = init.signal
      if (signal?.aborted) throw aborted()
      const { pathname } = new URL(url)
      const method = (init.method ?? 'GET').toUpperCase()
      const body = init.body ? JSON.parse(init.body) : null
      calls.push({ method, path: pathname, body, signal })
      if (method === 'GET' && pathname === '/api/tags') return json({ models: models.map(tag) })
      if (method === 'POST' && pathname === '/api/chat') return chat(body, signal)
      return new Response('', { status: 404 })
    },
  }
}
