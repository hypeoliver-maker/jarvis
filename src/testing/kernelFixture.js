import { createEventLog, EventLogError } from '../kernel/events.js'

// Test support for the kernel (src/kernel). Nothing here is production code and nothing here talks to a real service or model: tools are
// spies, "models" are scripts. Kept out of src/kernel on purpose: providers are adapters and live OUTSIDE the kernel (Kernel Decision #3).

/** A tool definition whose handler records every call, so a test can prove whether it ran and with what. */
export function spyTool({ platform = 'mock', capability = 'act', authority = 'read', result = 'done', ...rest } = {}) {
  const calls = []
  const def = {
    platform,
    capability,
    authority,
    description: `${platform}.${capability}`,
    params: { type: 'object', properties: {} },
    ...rest,
    run: (args, ctx) => {
      calls.push({ args, ctx })
      return typeof result === 'function' ? result(args, ctx) : result
    },
  }
  return { def, calls, name: `${platform}.${capability}` }
}

/** A real event log that refuses to record the given event types: the way to test "no record, no execution". */
export function logFailingOn(types, options) {
  const log = createEventLog(options)
  const failing = new Set([].concat(types))
  return {
    record(event) {
      if (failing.has(event?.type)) throw new EventLogError('record_failed', `simulated failure while recording ${event.type}`)
      return log.record(event)
    },
    events: log.events,
    subscribe: log.subscribe,
    get size() {
      return log.size
    },
  }
}

/**
 * A provider that answers from a script. `script` is either an array (one step per call; a step is a response object or a
 * function (request, callNumber) => response) or a single function that answers every call. `requests` keeps a private copy of
 * what the kernel sent, so a test can assert what the model was and was not shown.
 */
export function scriptedProvider(script, { id = 'scripted', locality = 'local' } = {}) {
  const queue = Array.isArray(script) ? [...script] : null
  const requests = []
  return {
    id,
    locality,
    requests,
    async chat(request) {
      requests.push(JSON.parse(JSON.stringify({ messages: request.messages, tools: request.tools })))
      const step = queue ? queue.shift() : script
      if (step === undefined) throw new Error('scriptedProvider: the script ran out')
      return typeof step === 'function' ? step(request, requests.length) : step
    },
  }
}

/** The same neutral steps ({ text?, calls?: [{ name, args }] }) as native tool calls, with provider-chosen ids the kernel must ignore. */
export const nativeProvider = (steps, { id = 'native', locality = 'local' } = {}) =>
  scriptedProvider(
    steps.map(({ text = '', calls = [] }) => ({ text, toolCalls: calls.map((c, i) => ({ id: `native-${i}`, name: c.name, args: c.args })) })),
    { id, locality },
  )

/** The same steps in a different encoding: the "model" writes text, and this adapter turns `CALL <tool> <json>` lines into port tool calls. */
export function textProtocolProvider(steps, { id = 'text-protocol', locality = 'cloud' } = {}) {
  const raw = steps.map(({ text = '', calls = [] }) => [text, ...calls.map((c) => `CALL ${c.name} ${JSON.stringify(c.args ?? {})}`)].filter(Boolean).join('\n'))
  return {
    id,
    locality,
    async chat() {
      const out = raw.shift() ?? ''
      const toolCalls = []
      const prose = []
      for (const line of out.split('\n')) {
        const m = /^CALL (\S+) (.*)$/.exec(line)
        if (m) toolCalls.push({ name: m[1], args: JSON.parse(m[2]) })
        else prose.push(line)
      }
      return { text: prose.join('\n'), toolCalls }
    },
  }
}
