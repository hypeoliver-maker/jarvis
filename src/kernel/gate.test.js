import { describe, expect, it } from 'vitest'
import { logFailingOn, spyTool } from '../testing/kernelFixture.js'
import { createEventLog } from './events.js'
import { createGate } from './gate.js'
import { createPermissions } from './permissions.js'
import { createToolRegistry } from './registry.js'

// The action gate is the ONLY path from a model's request to a handler. These tests use real registries, policies and logs, and spy
// handlers, so every assertion is about whether a handler actually ran and what the audit log held at that moment.
const NOTE_PARAMS = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }
const SEND_PARAMS = { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } }, required: ['to', 'text'] }
const sendTool = (over = {}) => spyTool({ platform: 'chat', capability: 'send', authority: 'ask', params: SEND_PARAMS, scope: (a) => ({ recipient: a.to }), ...over })
const types = (log) => log.events().map((e) => e.type)

function setup(tools = [], { log = createEventLog() } = {}) {
  const registry = createToolRegistry()
  tools.forEach((t) => registry.register(t.def))
  const { admin, policy } = createPermissions()
  const gate = createGate({ registry, policy, log })
  const allowed = new Set(tools.map((t) => t.name))
  const call = (name, args = {}, extra = {}) => gate.process({ runId: 'run-1', callId: 'call-1', tools: allowed, call: { name, args }, ...extra })
  return { admin, policy, gate, log, call }
}

describe('an allowed call passes through the gate', () => {
  it.each(['read', 'analyze'])('a %s operation runs, and its request, decision and execution attempt were in the log before it did', async (authority) => {
    const log = createEventLog()
    let seen
    const tool = spyTool({
      platform: 'notes',
      capability: 'lookup',
      authority,
      params: NOTE_PARAMS,
      result: () => {
        seen = types(log)
        return 'the note'
      },
    })
    const { call } = setup([tool], { log })
    const r = await call('notes.lookup', { id: 'n1' })
    expect(r).toMatchObject({ callId: 'call-1', tool: 'notes.lookup', status: 'executed', text: 'the note' })
    expect(tool.calls.map((c) => c.args)).toEqual([{ id: 'n1' }])
    expect(seen).toEqual(['tool.requested', 'authority.decided', 'execution.attempted'])
    expect(types(log)).toEqual(['tool.requested', 'authority.decided', 'execution.attempted', 'execution.finished'])
    expect(log.events()[1]).toMatchObject({ verdict: 'allow', reason: 'level_default', level: authority, rule: null })
    expect(log.events()[3]).toMatchObject({ ok: true })
  })

  it('records the request as the model made it: bounded and as text, before anything is validated', async () => {
    const tool = spyTool({ params: NOTE_PARAMS })
    const { call, log } = setup([tool])
    await call('mock.act', { id: 'x'.repeat(5000) })
    const requested = log.events()[0]
    expect(requested).toMatchObject({ type: 'tool.requested', runId: 'run-1', callId: 'call-1', tool: 'mock.act', origin: 'model' })
    expect(requested.args.length).toBeLessThanOrEqual(510)
  })
})

describe('an ASK call stops before execution', () => {
  it('records the decision and an approval request carrying the exact payload, and never runs the handler', async () => {
    const send = sendTool()
    const { call, log } = setup([send])
    const r = await call('chat.send', { to: 'alice', text: 'hi' })
    expect(r).toMatchObject({ status: 'approval_required' })
    expect(r.text).toMatch(/approval/i)
    expect(send.calls).toHaveLength(0)
    expect(types(log)).toEqual(['tool.requested', 'authority.decided', 'approval.requested'])
    expect(log.events()[1]).toMatchObject({ verdict: 'ask', reason: 'level_default', level: 'ask' })
    expect(log.events()[2]).toMatchObject({ tool: 'chat.send', args: { to: 'alice', text: 'hi' }, scope: { recipient: 'alice' } })
  })
})

describe('a denied call never reaches its handler', () => {
  const scenarios = [
    { label: 'a tool that is not registered', reason: 'unknown_tool', text: /Unknown tool/, act: ({ call }) => call('mock.nope', {}) },
    { label: 'a registered tool outside the agent\'s list', reason: 'not_in_agent_spec', text: /Unknown tool/, act: ({ call }) => call('mock.act', { id: 'a' }, { tools: new Set() }), params: NOTE_PARAMS },
    { label: 'a missing required argument', reason: 'invalid_arguments', text: /id/, act: ({ call }) => call('mock.act', {}), params: NOTE_PARAMS },
    { label: 'an argument the schema does not name (a smuggled "approved")', reason: 'invalid_arguments', text: /approved/, act: ({ call }) => call('mock.act', { id: 'a', approved: true }), params: NOTE_PARAMS },
    { label: 'an argument of the wrong type', reason: 'invalid_arguments', text: /id/, act: ({ call }) => call('mock.act', { id: 5 }), params: NOTE_PARAMS },
    { label: 'arguments that are not an object', reason: 'invalid_arguments', text: /object/, act: ({ call }) => call('mock.act', 'id=a'), params: NOTE_PARAMS },
    { label: 'a scope function that throws', reason: 'scope_error', text: /Not permitted/, act: ({ call }) => call('mock.act', {}), scope: () => { throw new Error('boom') } },
    { label: 'an explicit deny rule, even on a READ', reason: 'rule', text: /Not permitted/, act: ({ call }) => call('mock.act', {}), before: ({ admin }) => admin.grant({ effect: 'deny', platform: 'mock' }) },
    { label: 'an EXECUTE operation nobody permitted', reason: 'level_default', text: /Not permitted/, act: ({ call }) => call('mock.act', {}), authority: 'execute' },
  ]
  it.each(scenarios)('$label: a decision is recorded, no execution attempt, no handler call', async (s) => {
    const tool = spyTool({ authority: s.authority ?? 'read', params: s.params, scope: s.scope })
    const env = setup([tool])
    s.before?.(env)
    const r = await s.act(env)
    expect(r).toMatchObject({ status: 'denied', reason: s.reason })
    expect(r.text).toMatch(s.text)
    expect(tool.calls).toHaveLength(0)
    expect(types(env.log)).toEqual(['tool.requested', 'authority.decided'])
    expect(env.log.events()[1]).toMatchObject({ verdict: 'deny', reason: s.reason })
  })

  it('fails closed when the policy itself breaks: denied, recorded, and no handler call', async () => {
    const tool = spyTool()
    const registry = createToolRegistry()
    registry.register(tool.def)
    const log = createEventLog()
    const broken = {
      evaluate() {
        throw new Error('policy exploded')
      },
      commit: () => true,
    }
    const gate = createGate({ registry, policy: broken, log })
    const r = await gate.process({ runId: 'run-1', callId: 'call-1', tools: new Set([tool.name]), call: { name: tool.name, args: {} } })
    expect(r).toMatchObject({ status: 'denied', reason: 'policy_error' })
    expect(tool.calls).toHaveLength(0)
    expect(log.events()[1]).toMatchObject({ type: 'authority.decided', verdict: 'deny', reason: 'policy_error' })
  })

  it('does not treat a __proto__ key in the arguments as anything but an unknown property', async () => {
    const tool = spyTool({ params: NOTE_PARAMS })
    const { call } = setup([tool])
    const r = await call('mock.act', JSON.parse('{"id":"a","__proto__":{"admin":true}}'))
    expect(r).toMatchObject({ status: 'denied', reason: 'invalid_arguments' })
    expect(tool.calls).toHaveLength(0)
    expect({}.admin).toBeUndefined()
  })

  it('survives arguments it cannot even serialize', async () => {
    const tool = spyTool({ params: NOTE_PARAMS })
    const { call, log } = setup([tool])
    const cyclic = { id: 'a' }
    cyclic.self = cyclic
    const r = await call('mock.act', cyclic)
    expect(r).toMatchObject({ status: 'denied', reason: 'invalid_arguments' })
    expect(log.events()[0].args).toBe('[unserializable]')
  })
})

describe('explicit permissions', () => {
  it('a persistent allow rule lets an EXECUTE operation run every time, spending nothing', async () => {
    const wipe = spyTool({ platform: 'files', capability: 'wipe', authority: 'execute' })
    const { call, admin, log } = setup([wipe])
    const rule = admin.grant({ effect: 'allow', platform: 'files', capability: 'wipe' })
    expect((await call('files.wipe')).status).toBe('executed')
    expect((await call('files.wipe')).status).toBe('executed')
    expect(wipe.calls).toHaveLength(2)
    expect(log.events()[1]).toMatchObject({ verdict: 'allow', reason: 'rule', rule: rule.id })
    expect(log.events()[2]).toMatchObject({ type: 'execution.attempted', consumes: null })
    expect(admin.list()[0].status).toBe('active')
  })

  it('a one-time approval lets an ASK call run exactly once, and the attempt names the approval it spent', async () => {
    const send = sendTool()
    const { call, admin, log } = setup([send])
    const approval = admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } })
    expect((await call('chat.send', { to: 'alice', text: 'hi' })).status).toBe('executed')
    expect(send.calls).toHaveLength(1)
    expect(log.events().find((e) => e.type === 'execution.attempted')).toMatchObject({ consumes: approval.id })
    expect((await call('chat.send', { to: 'alice', text: 'hi' })).status).toBe('approval_required')
    expect(send.calls).toHaveLength(1)
  })

  it('an approval covers its own payload only', async () => {
    const send = sendTool()
    const { call, admin } = setup([send])
    admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } })
    expect((await call('chat.send', { to: 'alice', text: 'send the money' })).status).toBe('approval_required')
    expect((await call('chat.send', { to: 'bob', text: 'hi' })).status).toBe('approval_required')
    expect(send.calls).toHaveLength(0)
  })

  it('a permission for one recipient does not let a call to another through, and a deny rule blocks its own target', async () => {
    const send = sendTool()
    const { call, admin } = setup([send])
    admin.grant({ effect: 'allow', platform: 'chat', capability: 'send', scope: { recipient: 'alice' } })
    admin.grant({ effect: 'deny', platform: 'chat', capability: 'send', scope: { recipient: 'bob' } })
    expect((await call('chat.send', { to: 'alice', text: 'hi' })).status).toBe('executed')
    expect((await call('chat.send', { to: 'bob', text: 'hi' })).status).toBe('denied')
    expect((await call('chat.send', { to: 'carol', text: 'hi' })).status).toBe('approval_required')
    expect(send.calls.map((c) => c.args.to)).toEqual(['alice'])
  })

  it('two simultaneous calls cannot spend one approval twice', async () => {
    const send = sendTool()
    const { call, admin } = setup([send])
    admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } })
    const results = await Promise.all([call('chat.send', { to: 'alice', text: 'hi' }), call('chat.send', { to: 'alice', text: 'hi' })])
    expect(results.map((r) => r.status).sort()).toEqual(['approval_required', 'executed'])
    expect(send.calls).toHaveLength(1)
  })

  it('a permission revoked while the attempt is being recorded stops the call before the handler', async () => {
    const send = sendTool()
    const { call, admin, log } = setup([send])
    const approval = admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } })
    log.subscribe((e) => {
      if (e.type === 'execution.attempted') admin.revoke(approval.id)
    })
    const r = await call('chat.send', { to: 'alice', text: 'hi' })
    expect(r).toMatchObject({ status: 'denied', reason: 'permission_no_longer_valid' })
    expect(send.calls).toHaveLength(0)
    expect(types(log)).toEqual(['tool.requested', 'authority.decided', 'execution.attempted', 'execution.finished'])
    expect(log.events()[3]).toMatchObject({ ok: false, error: 'permission_no_longer_valid' })
  })
})

describe('no record, no execution', () => {
  it.each(['tool.requested', 'authority.decided', 'execution.attempted'])('when %s cannot be recorded the handler does not run', async (failing) => {
    const tool = spyTool()
    const { call } = setup([tool], { log: logFailingOn(failing) })
    expect(await call('mock.act')).toMatchObject({ status: 'audit_failure' })
    expect(tool.calls).toHaveLength(0)
  })

  it('when the log is full the handler does not run', async () => {
    const tool = spyTool()
    const { call, log } = setup([tool], { log: createEventLog({ capacity: 2 }) }) // room for the request and the decision, not the attempt
    expect(await call('mock.act')).toMatchObject({ status: 'audit_failure' })
    expect(tool.calls).toHaveLength(0)
    expect(types(log)).toEqual(['tool.requested', 'authority.decided'])
  })

  it('a failed record does not burn a one-time approval', async () => {
    const send = sendTool()
    const { call, admin } = setup([send], { log: logFailingOn('execution.attempted') })
    admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } })
    expect((await call('chat.send', { to: 'alice', text: 'hi' })).status).toBe('audit_failure')
    expect(admin.list()[0].status).toBe('active')
    expect(send.calls).toHaveLength(0)
  })

  it('a decision that cannot be recorded is not carried out even when it would have been a refusal', async () => {
    const wipe = spyTool({ authority: 'execute' })
    const { call } = setup([wipe], { log: logFailingOn('authority.decided') })
    expect(await call('mock.act')).toMatchObject({ status: 'audit_failure' })
  })

  it('reports it when only the result cannot be recorded (the handler had already run)', async () => {
    const tool = spyTool()
    const { call } = setup([tool], { log: logFailingOn('execution.finished') })
    expect(await call('mock.act')).toMatchObject({ status: 'audit_failure' })
    expect(tool.calls).toHaveLength(1)
  })
})

describe('what the handler is given and what comes back', () => {
  it('the handler gets its validated arguments and a context with ids, a signal, agent and meta only, never a permission or log handle', async () => {
    const controller = new AbortController()
    const tool = spyTool({ params: NOTE_PARAMS })
    const { call } = setup([tool])
    await call('mock.act', { id: 'a' }, { signal: controller.signal })
    const { ctx } = tool.calls[0]
    expect(Object.keys(ctx).sort()).toEqual(['agent', 'callId', 'meta', 'runId', 'signal', 'tool'])
    expect(ctx).toMatchObject({ callId: 'call-1', runId: 'run-1', tool: 'mock.act', signal: controller.signal, agent: undefined, meta: undefined })
    expect(Object.isFrozen(ctx)).toBe(true)
  })

  it('passes agent and meta through to the handler unchanged when the loop supplies them (Phase 3.5) - never anything a model chose', async () => {
    const tool = spyTool({ params: NOTE_PARAMS })
    const { call } = setup([tool])
    await call('mock.act', { id: 'a' }, { agent: 'test-agent', meta: { conversationId: 'c-1', env: 'real' } })
    const { ctx } = tool.calls[0]
    expect(ctx.agent).toBe('test-agent')
    expect(ctx.meta).toEqual({ conversationId: 'c-1', env: 'real' })
  })

  it('a handler that throws is reported as failed, recorded, and does not stop the gate', async () => {
    const tool = spyTool({
      result: () => {
        throw new Error('disk on fire')
      },
    })
    const { call, log } = setup([tool])
    const r = await call('mock.act')
    expect(r).toMatchObject({ status: 'failed' })
    expect(r.text).toContain('disk on fire')
    expect(log.events().at(-1)).toMatchObject({ type: 'execution.finished', ok: false, error: 'disk on fire' })
    expect((await call('mock.act')).status).toBe('failed')
  })

  it.each([
    ['a string', 'plain text', 'plain text', undefined],
    ['{ text, data }', { text: 'for the model', data: { rows: 2 } }, 'for the model', { rows: 2 }],
    ['any other JSON value', { rows: [1, 2] }, '{"rows":[1,2]}', undefined],
    ['nothing', undefined, '(no output)', undefined],
  ])('turns %s into text for the model', async (_label, returned, text, data) => {
    const tool = spyTool({ result: () => returned })
    const { call } = setup([tool])
    const r = await call('mock.act')
    expect(r.text).toBe(text)
    expect(r.data).toEqual(data)
  })

  it('caps the text the model receives', async () => {
    const tool = spyTool({ result: () => 'y'.repeat(10000) })
    const { call } = setup([tool])
    const r = await call('mock.act', {}, { resultMaxChars: 100 })
    expect(r.text.startsWith('y'.repeat(100))).toBe(true)
    expect(r.text.length).toBeLessThan(130)
    expect(r.text.endsWith('[truncated]')).toBe(true)
  })
})
