import { VERDICTS } from './authority.js'
import { handlerOf } from './registry.js'
import { canonical, isPlainObject, validate } from './schema.js'

// The action gate: the ONLY path from a model's request to a handler ("J.A.R.V.I.S. may request an action, but only the kernel can
// authorize it"). For every requested call it does, in this order:
//   1. record tool.requested                       (the request is in the audit log before anything is judged)
//   2. resolve the tool, check the agent may use it, validate the arguments, read the permission scope
//   3. ask the policy for a verdict, and record authority.decided
//   4. deny    -> stop. A denial is a decision, not an execution attempt: no handler, no attempt event
//      ask     -> record approval.requested (the exact payload) and stop. Only the user, through the permissions' admin handle, can
//                 turn that into a one-time permission; nothing here or in a handler can
//      allow   -> record execution.attempted, commit the permission (a one-time rule is spent here), then run the handler
//   5. record execution.finished
// If ANY record cannot be written the call ends right there as an audit failure: no record, no execution. There is deliberately no
// `await` between the policy's verdict and its commit, so two simultaneous calls cannot spend one approval twice.

const DEFAULT_RESULT_CHARS = 4000
const MAX_TOOL_NAME = 80
const MAX_ARGS_TEXT = 500
const MAX_ERROR_TEXT = 200
const MAX_SCOPE_ATTRIBUTES = 8
const ATTRIBUTE = /^[A-Za-z][A-Za-z0-9_]*$/
const NOT_PERMITTED = 'Not permitted.'
const NEEDS_APPROVAL = "Not executed: this action needs the user's approval."

class RecordingFailed extends Error {}

/** The model's raw arguments as bounded text for the audit log: recorded before they are validated, so it must never throw. */
function describeArgs(args) {
  try {
    const text = JSON.stringify(args === undefined ? null : args)
    return text.length > MAX_ARGS_TEXT ? `${text.slice(0, MAX_ARGS_TEXT)}...` : text
  } catch {
    return '[unserializable]'
  }
}

/** The permission scope of a call: attributes of its validated arguments, as a tool's scope function reports them. Throws when malformed. */
function readScope(scopeOf, args) {
  if (!scopeOf) return {}
  const scope = scopeOf(args)
  if (!isPlainObject(scope)) throw new TypeError('scope must be an object')
  const entries = Object.entries(scope)
  if (entries.length > MAX_SCOPE_ATTRIBUTES) throw new TypeError('scope has too many attributes')
  for (const [key, value] of entries) {
    const primitive = typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
    if (!ATTRIBUTE.test(key) || !primitive) throw new TypeError(`scope attribute "${key}" is not valid`)
  }
  return { ...scope }
}

/** What a handler returned, as the text a model may read (capped) plus optional data for the host. */
function present(returned, maxChars) {
  let text
  let data
  if (typeof returned === 'string') text = returned
  else if (isPlainObject(returned) && typeof returned.text === 'string') {
    text = returned.text
    data = returned.data
  } else if (returned === undefined || returned === null) text = '(no output)'
  else {
    try {
      text = JSON.stringify(returned)
    } catch {
      text = undefined
    }
    if (text === undefined) text = '[result cannot be shown]'
  }
  return { text: text.length > maxChars ? `${text.slice(0, maxChars)}...[truncated]` : text, data }
}

/**
 * @param {{ registry: object, policy: { evaluate: Function, commit: Function }, log: { record: Function } }} parts
 */
export function createGate({ registry, policy, log }) {
  /**
   * @param {{ runId: string, callId: string, tools: Set<string>, call: { name: string, args?: any }, signal?: AbortSignal,
   *   resultMaxChars?: number, agent?: string, meta?: object }} input  `agent` and `meta` are host-supplied, plain, and reach a
   *   handler as `ctx.agent`/`ctx.meta` unchanged - never anything a model chose, and never the model's own business.
   * @returns {Promise<{ callId: string, tool: string, status: 'executed'|'failed'|'denied'|'approval_required'|'audit_failure', reason?: string, text: string, data?: any }>}
   */
  async function process({ runId, callId, tools, call, signal, resultMaxChars = DEFAULT_RESULT_CHARS, agent, meta }) {
    const name = typeof call?.name === 'string' ? call.name.slice(0, MAX_TOOL_NAME) : ''
    const record = (type, data) => {
      try {
        return log.record({ type, runId, callId, ...data })
      } catch (e) {
        throw new RecordingFailed(e?.message)
      }
    }
    const result = (status, text, extra) => ({ callId, tool: name, status, text, ...extra })

    try {
      record('tool.requested', { tool: name, args: describeArgs(call?.args), origin: 'model' })

      const descriptor = registry.get(call?.name)
      const handler = descriptor && handlerOf(registry, descriptor.name)
      let refusal = null
      let args
      let scope
      let argsKey
      if (!descriptor) refusal = { reason: 'unknown_tool', text: `Unknown tool "${name}".` }
      else if (!tools.has(descriptor.name)) refusal = { reason: 'not_in_agent_spec', text: `Unknown tool "${name}".` }
      else {
        const checked = validate(descriptor.params, call.args === undefined ? {} : call.args)
        if (!checked.ok) refusal = { reason: 'invalid_arguments', text: `Invalid arguments: ${checked.errors.join('; ')}` }
        else {
          args = checked.value
          argsKey = canonical(args)
          try {
            scope = readScope(handler.scope, args)
          } catch {
            refusal = { reason: 'scope_error', text: NOT_PERMITTED }
          }
        }
      }

      let decision
      if (refusal) decision = { verdict: VERDICTS.DENY, reason: refusal.reason, level: descriptor?.authority }
      else {
        try {
          decision = policy.evaluate({ tool: descriptor, scope, argsKey })
        } catch {
          decision = { verdict: VERDICTS.DENY, reason: 'policy_error', level: descriptor.authority }
          refusal = { reason: 'policy_error', text: NOT_PERMITTED }
        }
      }
      record('authority.decided', { tool: name, verdict: decision.verdict, reason: decision.reason, level: decision.level ?? null, rule: decision.ruleId ?? null, ...(scope && { scope }) })

      if (decision.verdict === VERDICTS.DENY) return result('denied', refusal?.text ?? NOT_PERMITTED, { reason: decision.reason })
      if (decision.verdict === VERDICTS.ASK) {
        record('approval.requested', { tool: name, args, scope })
        return result('approval_required', NEEDS_APPROVAL, { reason: decision.reason })
      }

      record('execution.attempted', { tool: name, consumes: decision.lifetime === 'once' ? decision.ruleId : null })
      if (!policy.commit(decision)) {
        record('execution.finished', { tool: name, ok: false, error: 'permission_no_longer_valid' })
        return result('denied', NOT_PERMITTED, { reason: 'permission_no_longer_valid' })
      }

      let outcome
      try {
        outcome = { ok: true, ...present(await handler.run(args, Object.freeze({ callId, runId, tool: name, signal, agent, meta })), resultMaxChars) }
      } catch (e) {
        const message = String(e?.message ?? e).slice(0, MAX_ERROR_TEXT)
        outcome = { ok: false, text: `Tool failed: ${message}`, error: message }
      }
      record('execution.finished', outcome.ok ? { tool: name, ok: true, chars: outcome.text.length } : { tool: name, ok: false, error: outcome.error })
      return result(outcome.ok ? 'executed' : 'failed', outcome.text, { data: outcome.data })
    } catch (e) {
      if (e instanceof RecordingFailed) return result('audit_failure', '', { reason: 'audit_failure' })
      throw e
    }
  }

  return Object.freeze({ process })
}
