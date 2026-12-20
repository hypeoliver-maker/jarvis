import { createEventLog } from './events.js'
import { createGate } from './gate.js'
import { runLoop } from './loop.js'
import { createPermissions } from './permissions.js'

/**
 * Wires the kernel: a tool registry, a policy and an audit log, behind one action gate and one bounded run loop.
 *
 * The host keeps the `admin` handle of the permissions (the user's authority) and passes only `policy` here, so nothing inside the
 * kernel, no tool handler and no model-facing value can create, change or escalate a permission.
 *
 * @param {{ registry: object, policy?: object, log?: object, now?: () => number }} parts
 *   `policy` defaults to the default authority policy with no rules; `log` to a fresh in-memory event log; `now` to Date.now
 */
export function createKernel({ registry, policy = createPermissions().policy, log = createEventLog(), now = Date.now } = {}) {
  if (!registry || typeof registry.get !== 'function' || typeof registry.describe !== 'function') throw new TypeError('createKernel needs a tool registry')
  if (typeof policy?.evaluate !== 'function' || typeof policy?.commit !== 'function') throw new TypeError('createKernel needs a policy from createPermissions()')
  if (typeof log?.record !== 'function' || typeof log?.events !== 'function' || typeof log?.subscribe !== 'function') throw new TypeError('createKernel needs an event log')

  let runs = 0
  let calls = 0
  const ids = { run: () => `run-${++runs}`, call: () => `call-${++calls}` }
  const gate = createGate({ registry, policy, log })

  return Object.freeze({
    /**
     * Runs one agent once. See loop.js for the outcome: `{ runId, status, text, calls, error? }` with status final, max_model_calls,
     * timeout, aborted, error (provider_error / provider_contract / audit_failure / egress_denied) or max_model_calls. Rejects only
     * when the call itself is misconfigured (provider, agent spec, input, history, context or meta).
     * @param {{ agent: import('./loop.js').AgentSpec, provider: import('./model.js').ModelProvider, input: { origin: string, text: string },
     *   signal?: AbortSignal, history?: object[], context?: object[], meta?: object }} options  `history`/`context`/`meta` are
     *   additive and optional (Phase 3.5): omitted, a run is byte-identical to before this seam existed. See loop.js's runLoop() for
     *   their exact shape and handling.
     */
    run: ({ agent, provider, input, signal, history, context, meta } = {}) => runLoop({ gate, registry, log, ids, now, provider, agent, input, signal, history, context, meta }),
    /** A snapshot of the audit log. */
    events: () => log.events(),
    /** Watches events as they are recorded (a UI, a notifier). Returns the unsubscribe function. */
    subscribe: (listener) => log.subscribe(listener),
  })
}
