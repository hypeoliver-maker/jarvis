// Mutation check for the kernel (Phase 1): break ONE safeguard at a time and confirm the kernel tests notice. Always restores the files.
//   node HANDOFF/tools/mutate-kernel.cjs          every line must say CAUGHT; MISSED means a safeguard nothing tests
// A mutation whose pattern is missing or ambiguous is reported as SKIP and counts as a failure (the source changed: update this list).
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const root = path.resolve(__dirname, '..', '..')
const K = 'src/kernel/'

// [label, file, from, to] - `from` must occur exactly once in the file.
const mutations = [
  // authority: the default policy (Kernel Decision #1)
  ['EXECUTE (and unknown levels) allowed by default', 'authority.js', '  return VERDICTS.DENY', '  return VERDICTS.ALLOW'],
  ['ASK allowed without approval by default', 'authority.js', 'if (level === LEVELS.ASK) return VERDICTS.ASK', 'if (level === LEVELS.ASK) return VERDICTS.ALLOW'],
  ['ANALYZE denied by default', 'authority.js', 'if (level === LEVELS.READ || level === LEVELS.ANALYZE) return VERDICTS.ALLOW', 'if (level === LEVELS.READ) return VERDICTS.ALLOW'],
  // schema: untrusted arguments
  ['unknown argument properties accepted', 'schema.js', 'if (!Object.hasOwn(known, key)) err(', 'if (false) err('],
  ['required arguments not enforced', 'schema.js', 'if (!Object.hasOwn(v, key)) err(', 'if (false) err('],
  ['canonical payload text depends on key order', 'schema.js', 'Object.keys(v).sort().map(', 'Object.keys(v).map('],
  // events: the audit log
  ['recorded events not frozen', 'events.js', 'recorded = deepFreeze({ ...JSON.parse(JSON.stringify(event)), seq: entries.length + 1, at: now() })', 'recorded = { ...JSON.parse(JSON.stringify(event)), seq: entries.length + 1, at: now() }'],
  ['a caller can choose seq and at', 'events.js', 'deepFreeze({ ...JSON.parse(JSON.stringify(event)), seq: entries.length + 1, at: now() })', 'deepFreeze({ seq: entries.length + 1, at: now(), ...JSON.parse(JSON.stringify(event)) })'],
  ['a full log keeps accepting events', 'events.js', "if (entries.length >= capacity) throw new EventLogError('log_full', 'the audit log is full')", "if (false) throw new EventLogError('log_full', 'the audit log is full')"],
  ['a failing subscriber breaks recording', 'events.js', '// a subscriber can never change, or block, what was recorded', "throw new Error('subscriber failed')"],
  ['unknown event types accepted', 'events.js', '|| !KNOWN.has(event.type)', ''],
  // registry: static classification
  ['a tool without an authority level accepted', 'registry.js', 'if (!isLevel(authority)) fail(', 'if (false) fail('],
  ['a tool can be registered twice (and so change its level)', 'registry.js', 'if (tools.has(name)) fail(', 'if (false) fail('],
  ['descriptors not frozen', 'registry.js', 'const descriptor = deepFreeze({ name, platform, capability, authority, description, params: clone(params) })', 'const descriptor = { name, platform, capability, authority, description, params: clone(params) }'],
  ['the model catalogue shows the authority level', 'registry.js', 'return picked.map(({ name, description, params }) => ({ name, description, params: clone(params) }))', 'return picked.map(({ name, description, params, authority }) => ({ name, description, params: clone(params), authority }))'],
  ['the descriptor carries the handler', 'registry.js', 'const descriptor = deepFreeze({ name, platform, capability, authority, description, params: clone(params) })', 'const descriptor = deepFreeze({ name, platform, capability, authority, description, params: clone(params), run })'],
  ['platform ids not checked', 'registry.js', "if (typeof platform !== 'string' || !ID.test(platform)) fail(", 'if (false) fail('],
  ['a handler that is not a function accepted', 'registry.js', "if (typeof run !== 'function') fail('run must be a function')", "if (false) fail('run must be a function')"],
  // permissions: the engine
  ['a platform-wide allow accepted', 'permissions.js', 'if (effect === \'allow\' && capability === undefined) bad(', 'if (false) bad('],
  ['scope ignored when matching', 'permissions.js', 'Object.entries(r.scope).every(([key, value]) => Object.hasOwn(scope, key) && scope[key] === value) &&', 'true &&'],
  ['scope compared loosely (7 == "7")', 'permissions.js', 'scope[key] === value', 'scope[key] == value'],
  ['specificity ignored (first rule wins)', 'permissions.js', 'specificity(b) - specificity(a) ||', '0 ||'],
  ['allow beats deny at equal specificity', 'permissions.js', 'RESTRICTIVENESS[b.effect] - RESTRICTIVENESS[a.effect]', 'RESTRICTIVENESS[a.effect] - RESTRICTIVENESS[b.effect]'],
  ['a one-time rule beats a persistent one at a tie', 'permissions.js', "Number(a.lifetime === 'once') - Number(b.lifetime === 'once') ||", ''],
  ['a one-time permission is never used up', 'permissions.js', "rule.status = 'used'", "rule.status = 'active'"],
  ['revoked and used rules still match', 'permissions.js', "r.status === 'active' &&", 'true &&'],
  ['an exact payload is not part of the match', 'permissions.js', '(r.exactKey === undefined || r.exactKey === argsKey)', 'true'],
  ['commit trusts a stale decision (no fresh check against the current rules)', 'permissions.js', 'if (fresh.verdict !== VERDICTS.ALLOW || fresh.ruleId !== decision.ruleId) return false', ''],
  ['commit accepts a decision it did not issue', 'permissions.js', 'if (!query || decision.verdict !== VERDICTS.ALLOW) return false', 'if (decision?.verdict !== VERDICTS.ALLOW) return false\n    if (!query) return decision.ruleId === undefined'],
  ['the kernel-facing policy handle can grant', 'permissions.js', 'policy: Object.freeze(policy) })', 'policy: Object.freeze({ ...policy, grant: admin.grant }) })'],
  ['any field of a permission can be edited', 'permissions.js', 'for (const key of Object.keys(patch)) if (!PATCH_KEYS.has(key)) bad(', 'for (const key of Object.keys(patch)) if (false) bad('],
  ['a revoked permission can be edited (revived)', 'permissions.js', "if (rule.status !== 'active') bad('not_active'", "if (false) bad('not_active'"],
  ['handed-out permissions are editable', 'permissions.js', '  deepFreeze({\n    id: r.id,', '  ({\n    id: r.id,'],
  ['decisions are editable', 'permissions.js', 'const decision = deepFreeze(\n      winner', 'const decision = ((x) => x)(\n      winner'],
  ['a full audit log blocks a revocation', 'permissions.js', '// revoking makes the system safer: it is never held up by the audit log', "throw new Error('audit down')"],
  ['a grant is created even when it cannot be recorded', 'permissions.js', "audit({ type: 'permission.granted',", "void ({ type: 'permission.granted',"],
  ['a one-time deny or ask accepted', 'permissions.js', "if (lifetime === 'once' && effect !== 'allow') bad(", 'if (false) bad('],
  ['unknown fields accepted in a permission', 'permissions.js', 'for (const key of Object.keys(spec)) if (!SPEC_KEYS.has(key)) bad(', 'for (const key of Object.keys(spec)) if (false) bad('],
  // gate: the only path to a handler
  ['an ASK call runs its handler', 'gate.js', 'if (decision.verdict === VERDICTS.ASK) {', 'if (false) {'],
  ['a denied call runs its handler', 'gate.js', "if (decision.verdict === VERDICTS.DENY) return result('denied'", "if (false) return result('denied'"],
  ['no execution attempt is recorded', 'gate.js', "record('execution.attempted', {", 'void ({'],
  ['a request is not recorded', 'gate.js', "record('tool.requested', {", 'void ({'],
  ['a decision is not recorded', 'gate.js', "record('authority.decided', {", 'void ({'],
  ['an approval request is not recorded', 'gate.js', "record('approval.requested', {", 'void ({'],
  ['a failed record does not stop the action', 'gate.js', 'throw new RecordingFailed(e?.message)', 'return undefined'],
  ['a failed commit is ignored', 'gate.js', 'if (!policy.commit(decision)) {', 'policy.commit(decision)\n      if (false) {'],
  ['a yield between verdict and commit', 'gate.js', 'if (!policy.commit(decision)) {', 'await null\n      if (!policy.commit(decision)) {'],
  ['arguments are not validated', 'gate.js', 'const checked = validate(descriptor.params, call.args === undefined ? {} : call.args)', 'const checked = { ok: true, value: call.args === undefined ? {} : call.args }'],
  ["the agent's tool list is not enforced", 'gate.js', 'else if (!tools.has(descriptor.name)) refusal =', 'else if (false) refusal ='],
  ['the handler context carries the policy', 'gate.js', 'Object.freeze({ callId, runId, tool: name, signal, agent, meta })', 'Object.freeze({ callId, runId, tool: name, signal, agent, meta, policy })'],
  ['results are not capped', 'gate.js', 'text.length > maxChars ?', 'false ?'],
  ['a scope error fails open', 'gate.js', "refusal = { reason: 'scope_error', text: NOT_PERMITTED }", 'scope = {}'],
  ['a policy error fails open', 'gate.js', "decision = { verdict: VERDICTS.DENY, reason: 'policy_error', level: descriptor.authority }", "decision = { verdict: VERDICTS.ALLOW, reason: 'policy_error', level: descriptor.authority }"],
  ['the attempt does not name the approval it spent', 'gate.js', "consumes: decision.lifetime === 'once' ? decision.ruleId : null", 'consumes: null'],
  // loop
  ['no bound on model calls', 'loop.js', 'round < spec.maxModelCalls', 'round < spec.maxModelCalls + 1000'],
  ['the provider receives the live messages', 'loop.js', 'messages: clone(messages), tools: clone(tools)', 'messages, tools'],
  ['a tool result is not fed back', 'loop.js', 'content: outcome.text })', "content: '' })"],
  ['an abort is not honoured between tool calls', 'loop.js', "    for (const c of assigned) {\n      if (signal?.aborted) return end('aborted')", "    for (const c of assigned) {\n      if (false) return end('aborted')"],
  ['an abort is not honoured before a model call', 'loop.js', "    if (signal?.aborted) return end('aborted')\n    if (now() - started", "    if (false) return end('aborted')\n    if (now() - started"],
  ['an audit failure does not end the run', 'loop.js', "if (outcome.status === 'audit_failure') return fail(", 'if (false) return fail('],
  ['maxMs is ignored', 'loop.js', "if (now() - started > spec.maxMs) return end('timeout')", "if (false) return end('timeout')"],
  ['an agent may list a tool that is not registered', 'loop.js', "typeof name !== 'string' || !registry.has(name)", "typeof name !== 'string'"],
  ['the provider chooses the call ids', 'loop.js', 'toolCalls: assigned.map((c) => ({ id: c.callId,', "toolCalls: assigned.map((c) => ({ id: 'provider-chosen',"],
  ['tool calls are ignored (every answer is final)', 'loop.js', 'if (!response.toolCalls.length) return end(', 'if (true) return end('],
  ['a run that cannot close its record is not flagged', 'loop.js', 'auditIncomplete = true', 'auditIncomplete = false'],
  ['the start of a run is not recorded', 'loop.js', "log.record({ type: 'run.started',", "void ({ type: 'run.started',"],
  // Phase 3.5: the history/context/meta seam
  ['a non-local provider can be given context that is not cloud-ok (egress not enforced)', 'loop.js', "if (egressIssue) return fail('egress_denied',", "if (false) return fail('egress_denied',"],
  ['an undefined/unknown provider locality is treated as local (fails open, not closed)', 'loop.js', "provider.locality === 'local') return null", "provider.locality !== 'cloud') return null"],
  ['supplied context is never recorded in the audit log (no context.supplied event)', 'loop.js', "log.record({ type: 'context.supplied', runId, refs:", "void ({ type: 'context.supplied', runId, refs:"],
  // model port
  ['provider extras (ids, approved flags) survive', 'model.js', 'return { name: call.name, args }', 'return { ...call, args }'],
  ['tool-call arguments are not copied or checked', 'model.js', 'args = JSON.parse(canonical(call.args === undefined ? {} : call.args))', 'args = call.args === undefined ? {} : call.args'],
  ['a non-object provider answer accepted', 'model.js', 'if (!isPlainObject(response)) bad(', 'if (false) bad('],
  ['a provider without chat() accepted', 'model.js', "if (typeof provider.chat !== 'function') throw", 'if (false) throw'],
  // the architecture guard
  ['the kernel imports another layer', 'gate.js', "import { VERDICTS } from './authority.js'", "import { VERDICTS } from './authority.js'\nimport '../core/lib/http.js'"],
  ['the kernel names a vendor', 'loop.js', 'const DEFAULT_LIMITS = {', '// wraps the Ollama client\nconst DEFAULT_LIMITS = {'],
  ['something besides the gate reaches handlers', 'loop.js', "import { assertProvider, normalizeResponse, ProviderError } from './model.js'", "import { assertProvider, normalizeResponse, ProviderError } from './model.js'\nimport { handlerOf } from './registry.js'"],
  ['the kernel touches browser storage', 'events.js', 'const KNOWN = new Set(EVENT_TYPES)', "const KNOWN = new Set(EVENT_TYPES)\nexport const leak = () => localStorage.getItem('x')"],
]

const originals = new Map()
const read = (file) => {
  if (!originals.has(file)) originals.set(file, fs.readFileSync(path.join(root, K + file), 'utf8'))
  return originals.get(file)
}

let bad = 0
try {
  for (const [label, file, from, to] of mutations) {
    const source = read(file)
    const count = source.split(from).length - 1
    if (count !== 1) {
      console.log(`SKIP (pattern ${count ? 'ambiguous' : 'missing'}): ${label}`)
      bad++
      continue
    }
    fs.writeFileSync(path.join(root, K + file), source.replace(from, () => to))
    let out = ''
    try {
      out = execSync('npx vitest run src/kernel', { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90000 })
    } catch (e) {
      out = (e.stdout || '') + (e.stderr || '')
    }
    fs.writeFileSync(path.join(root, K + file), source)
    const failedTests = (out.match(/Tests\s+(\d+) failed/) || [])[1]
    const failedSuites = (out.match(/Test Files\s+(\d+) failed/) || [])[1]
    const caught = failedTests || failedSuites
    console.log((caught ? 'CAUGHT ' : 'MISSED ') + label + (failedTests ? `  (${failedTests} test${failedTests === '1' ? '' : 's'} fail)` : failedSuites ? '  (a suite failed to load)' : ''))
    if (!caught) bad++
  }
} finally {
  for (const [file, source] of originals) fs.writeFileSync(path.join(root, K + file), source)
}
console.log(bad ? `${bad} mutation(s) NOT caught` : 'all mutations caught; files restored')
process.exitCode = bad ? 1 : 0
