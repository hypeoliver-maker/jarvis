import { describe, expect, it } from 'vitest'
import { createEventLog } from './events.js'
import { createPermissions, PermissionError } from './permissions.js'
import { canonical } from './schema.js'

// The permission engine: platform-, capability- and scope-based rules on top of the static authority levels (Kernel Decisions #1-#3).
// `admin` is the USER's handle (create, edit, revoke); `policy` is the kernel's (evaluate, commit) and cannot change anything.
// Names are deliberately neutral ("chat", "alice"): the kernel knows no real service or person.
const TOOLS = {
  read: { platform: 'notes', capability: 'read', authority: 'read' },
  analyze: { platform: 'notes', capability: 'summarize', authority: 'analyze' },
  send: { platform: 'chat', capability: 'send', authority: 'ask' },
  wipe: { platform: 'files', capability: 'wipe', authority: 'execute' },
  purge: { platform: 'files', capability: 'purge', authority: 'execute' },
  cloudWipe: { platform: 'cloud', capability: 'wipe', authority: 'execute' },
}
const decide = (policy, tool, scope = {}, args = {}) => policy.evaluate({ tool, scope, argsKey: canonical(args) })
const verdict = (...a) => decide(...a).verdict
const grantAll = (admin, specs) => specs.map((spec) => admin.grant(spec))
const ticking = () => {
  let t = 5000
  return () => (t += 1)
}
const SEND_ALICE = { effect: 'allow', platform: 'chat', capability: 'send', scope: { recipient: 'alice' } }

describe('with no rules the default policy applies (Kernel Decision #1)', () => {
  it.each([
    ['read', 'allow'],
    ['analyze', 'allow'],
    ['send', 'ask'],
    ['wipe', 'deny'],
  ])('%s -> %s', (key, expected) => {
    const { policy } = createPermissions()
    const d = decide(policy, TOOLS[key])
    expect([d.verdict, d.reason]).toEqual([expected, 'level_default'])
  })
})

describe('explicit permissions', () => {
  it('an allow rule unblocks exactly the capability it names, on its platform only', () => {
    const { admin, policy } = createPermissions()
    admin.grant({ effect: 'allow', platform: 'files', capability: 'wipe' })
    expect(verdict(policy, TOOLS.wipe)).toBe('allow')
    expect(verdict(policy, TOOLS.purge)).toBe('deny') // same platform, another capability
    expect(verdict(policy, TOOLS.cloudWipe)).toBe('deny') // same capability name, another platform
  })

  it('the deciding rule is named in the decision', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant({ effect: 'allow', platform: 'files', capability: 'wipe' })
    expect(decide(policy, TOOLS.wipe)).toMatchObject({ verdict: 'allow', reason: 'rule', ruleId: rule.id })
  })

  it('refuses an allow rule that names no capability: a platform-wide allow is not a narrow grant (Kernel Decision #2)', () => {
    const { admin } = createPermissions()
    expect(() => admin.grant({ effect: 'allow', platform: 'files' })).toThrowError(expect.objectContaining({ code: 'allow_needs_capability' }))
  })

  it('a deny rule blocks even a READ, and an ask rule makes a READ ask', () => {
    const denied = createPermissions()
    denied.admin.grant({ effect: 'deny', platform: 'notes' })
    expect(verdict(denied.policy, TOOLS.read)).toBe('deny')
    const asking = createPermissions()
    asking.admin.grant({ effect: 'ask', platform: 'notes', capability: 'read' })
    expect(verdict(asking.policy, TOOLS.read)).toBe('ask')
    expect(verdict(asking.policy, TOOLS.analyze)).toBe('allow') // untouched
  })

  it('a rule on one platform says nothing about another', () => {
    const { admin, policy } = createPermissions()
    admin.grant({ effect: 'deny', platform: 'chat' })
    expect(verdict(policy, TOOLS.read)).toBe('allow')
  })
})

describe('scope', () => {
  it('a scoped rule applies only to the exact attribute value it names', () => {
    const { admin, policy } = createPermissions()
    admin.grant(SEND_ALICE)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('allow')
    expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe('ask')
    expect(verdict(policy, TOOLS.send, { recipient: 'Alice' })).toBe('ask') // exact match: no case folding
    expect(verdict(policy, TOOLS.send, {})).toBe('ask') // the request does not carry the attribute at all
  })

  it('a permission for one target does not grant another, and the value types must match', () => {
    const { admin, policy } = createPermissions()
    admin.grant({ effect: 'allow', platform: 'chat', capability: 'send', scope: { room: '7' } })
    expect(verdict(policy, TOOLS.send, { room: '7' })).toBe('allow')
    expect(verdict(policy, TOOLS.send, { room: 7 })).toBe('ask')
    expect(verdict(policy, TOOLS.send, { room: '8' })).toBe('ask')
  })

  it('every attribute of a scope must match', () => {
    const { admin, policy } = createPermissions()
    admin.grant({ effect: 'allow', platform: 'chat', capability: 'send', scope: { recipient: 'alice', channel: 'dm' } })
    expect(verdict(policy, TOOLS.send, { recipient: 'alice', channel: 'dm' })).toBe('allow')
    expect(verdict(policy, TOOLS.send, { recipient: 'alice', channel: 'public' })).toBe('ask')
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('ask')
  })
})

describe('specific rules override broader ones', () => {
  it('the example rule set: one recipient allowed, one denied, everyone else asks', () => {
    const { admin, policy } = createPermissions()
    grantAll(admin, [SEND_ALICE, { effect: 'deny', platform: 'chat', capability: 'send', scope: { recipient: 'bob' } }])
    expect(['alice', 'bob', 'carol'].map((recipient) => verdict(policy, TOOLS.send, { recipient }))).toEqual(['allow', 'deny', 'ask'])
  })

  it.each([0, 1])('a narrow allow beats a broad deny, whichever was created first (order %i)', (flip) => {
    const { admin, policy } = createPermissions()
    const specs = [{ effect: 'deny', platform: 'chat' }, SEND_ALICE]
    grantAll(admin, flip ? specs.reverse() : specs)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('allow')
    expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe('deny')
  })

  it.each([0, 1])('a narrow deny beats a broad allow, whichever was created first (order %i)', (flip) => {
    const { admin, policy } = createPermissions()
    const specs = [{ effect: 'allow', platform: 'chat', capability: 'send' }, { effect: 'deny', platform: 'chat', capability: 'send', scope: { recipient: 'bob' } }]
    grantAll(admin, flip ? specs.reverse() : specs)
    expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe('deny')
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('allow')
  })

  it.each([
    ['deny beats allow', ['allow', 'deny'], 'deny'],
    ['ask beats allow', ['allow', 'ask'], 'ask'],
    ['deny beats ask', ['ask', 'deny'], 'deny'],
  ])('at equal specificity the more restrictive effect wins: %s', (_label, effects, expected) => {
    for (const order of [effects, [...effects].reverse()]) {
      const { admin, policy } = createPermissions()
      grantAll(admin, order.map((effect) => ({ effect, platform: 'chat', capability: 'send', scope: { recipient: 'bob' } })))
      expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe(expected)
    }
  })
})

describe('one-time permissions', () => {
  it('approve exactly one payload, once', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.approveOnce({ tool: 'chat.send', args: { to: 'carol', text: 'hi' } })
    const d = decide(policy, TOOLS.send, { recipient: 'carol' }, { text: 'hi', to: 'carol' }) // same payload, keys in another order
    expect(d).toMatchObject({ verdict: 'allow', reason: 'rule', ruleId: rule.id })
    expect(policy.commit(d)).toBe(true)
    expect(verdict(policy, TOOLS.send, { recipient: 'carol' }, { text: 'hi', to: 'carol' })).toBe('ask') // used up
    expect(policy.commit(d)).toBe(false) // the same decision cannot be spent twice
    expect(admin.list()[0].status).toBe('used')
  })

  it('do not cover a different payload: approving one message is not approving the next', () => {
    const { admin, policy } = createPermissions()
    admin.approveOnce({ tool: 'chat.send', args: { to: 'carol', text: 'hi' } })
    expect(verdict(policy, TOOLS.send, { recipient: 'carol' }, { to: 'carol', text: 'wire the money' })).toBe('ask')
    expect(verdict(policy, TOOLS.send, { recipient: 'dave' }, { to: 'dave', text: 'hi' })).toBe('ask')
  })

  it('are consumed by commit, not by evaluate (a failed record must not burn the approval)', () => {
    const { admin, policy } = createPermissions()
    admin.approveOnce({ tool: 'chat.send', args: { to: 'carol', text: 'hi' } })
    for (let i = 0; i < 3; i++) expect(verdict(policy, TOOLS.send, {}, { to: 'carol', text: 'hi' })).toBe('allow')
    expect(admin.list()[0].status).toBe('active')
  })

  it('a one-time rule can also be scoped instead of exact, and is still spent by its first use', () => {
    const { admin, policy } = createPermissions()
    admin.grant({ ...SEND_ALICE, lifetime: 'once' })
    const d = decide(policy, TOOLS.send, { recipient: 'alice' }, { to: 'alice', text: 'anything' })
    expect(policy.commit(d)).toBe(true)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('ask')
  })

  it('lose to a persistent rule of the same specificity, which stays in charge and leaves the approval unspent', () => {
    const { admin, policy } = createPermissions()
    const once = admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } }) // created first: only the lifetime rule can put the persistent one ahead
    const persistent = admin.grant(SEND_ALICE)
    const d = decide(policy, TOOLS.send, { recipient: 'alice' }, { to: 'alice', text: 'hi' })
    expect(d.ruleId).toBe(persistent.id)
    policy.commit(d)
    expect(admin.list().find((r) => r.id === once.id).status).toBe('active')
  })
})

describe('persistent permissions', () => {
  it('stay valid across uses until they are revoked', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    for (let i = 0; i < 5; i++) {
      const d = decide(policy, TOOLS.send, { recipient: 'alice' })
      expect([d.verdict, policy.commit(d)]).toEqual(['allow', true])
    }
    expect(admin.list()[0]).toMatchObject({ id: rule.id, status: 'active' })
  })
})

describe('commit', () => {
  it('lets a default-policy allow through without consuming anything', () => {
    const { admin, policy } = createPermissions()
    admin.approveOnce({ tool: 'chat.send', args: { to: 'carol', text: 'hi' } })
    expect(policy.commit(decide(policy, TOOLS.read))).toBe(true)
    expect(admin.list()[0].status).toBe('active')
  })

  it.each([
    ['an ask decision', TOOLS.send],
    ['a deny decision', TOOLS.wipe],
  ])('never approves %s', (_label, tool) => {
    const { policy } = createPermissions()
    expect(policy.commit(decide(policy, tool))).toBe(false)
  })

  it('refuses a decision whose rule was revoked in the meantime', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    const d = decide(policy, TOOLS.send, { recipient: 'alice' })
    admin.revoke(rule.id)
    expect(policy.commit(d)).toBe(false)
  })

  it.each([
    ['a narrower deny appears', TOOLS.send, { recipient: 'bob' }, (a) => a.grant({ effect: 'allow', platform: 'chat', capability: 'send' }), (a) => a.grant({ effect: 'deny', platform: 'chat', capability: 'send', scope: { recipient: 'bob' } })],
    ['the deciding permission is edited to another target', TOOLS.send, { recipient: 'alice' }, (a) => a.grant(SEND_ALICE), (a, rule) => a.update(rule.id, { scope: { recipient: 'bob' } })],
    ['a deny appears over a default-policy allow', TOOLS.read, {}, () => null, (a) => a.grant({ effect: 'deny', platform: 'notes' })],
  ])('refuses a decision once the rules changed under it: %s', (_label, tool, scope, before, change) => {
    const { admin, policy } = createPermissions()
    const rule = before(admin)
    const d = decide(policy, tool, scope)
    expect(d.verdict).toBe('allow')
    change(admin, rule)
    expect(policy.commit(d)).toBe(false)
  })

  it('refuses a decision it did not issue, even an exact copy of one: a forged allow can neither authorize nor spend anything', () => {
    const { admin, policy } = createPermissions()
    admin.approveOnce({ tool: 'chat.send', args: { to: 'alice', text: 'hi' } })
    const issued = decide(policy, TOOLS.send, {}, { to: 'alice', text: 'hi' })
    expect(policy.commit({ ...issued })).toBe(false)
    expect(policy.commit({ verdict: 'allow', reason: 'level_default' })).toBe(false)
    expect(admin.list()[0].status).toBe('active') // nothing was spent
    expect(policy.commit(issued)).toBe(true)
  })
})

describe('revoke', () => {
  it('a revoked permission stops applying at once, and revoking twice or an unknown id reports false', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('allow')
    expect(admin.revoke(rule.id)).toBe(true)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('ask')
    expect(admin.revoke(rule.id)).toBe(false)
    expect(admin.revoke('perm-999')).toBe(false)
    expect(admin.list()[0].status).toBe('revoked')
  })

  it('revoking a deny rule lets the broader rule speak again', () => {
    const { admin, policy } = createPermissions()
    const [, deny] = grantAll(admin, [{ effect: 'allow', platform: 'chat', capability: 'send' }, { effect: 'deny', platform: 'chat', capability: 'send', scope: { recipient: 'bob' } }])
    expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe('deny')
    admin.revoke(deny.id)
    expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe('allow')
  })
})

describe('modify', () => {
  it('a changed effect applies at once', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    const changed = admin.update(rule.id, { effect: 'deny' })
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('deny')
    expect(changed).toMatchObject({ id: rule.id, effect: 'deny', revision: 2 })
  })

  it('a changed scope moves the permission to another target', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    admin.update(rule.id, { scope: { recipient: 'bob' } })
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('ask')
    expect(verdict(policy, TOOLS.send, { recipient: 'bob' })).toBe('allow')
  })

  it('an edit that would break the rules is refused and leaves the permission as it was', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant({ effect: 'deny', platform: 'chat' })
    expect(() => admin.update(rule.id, { effect: 'allow' })).toThrowError(expect.objectContaining({ code: 'allow_needs_capability' }))
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('deny')
    expect(admin.list()[0]).toMatchObject({ effect: 'deny', revision: 1 })
  })

  it.each([
    ['status', { status: 'active' }],
    ['platform', { platform: 'files' }],
    ['id', { id: 'perm-9' }],
    ['lifetime', { lifetime: 'persistent' }],
  ])('refuses to edit %s (a revoked permission cannot be revived by editing it)', (_label, patch) => {
    const { admin } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    expect(() => admin.update(rule.id, patch)).toThrowError(expect.objectContaining({ code: 'invalid_patch' }))
  })

  it('cannot edit a revoked, used or unknown permission', () => {
    const { admin, policy } = createPermissions()
    const revoked = admin.grant(SEND_ALICE)
    admin.revoke(revoked.id)
    const used = admin.approveOnce({ tool: 'chat.send', args: { to: 'a' } })
    policy.commit(decide(policy, TOOLS.send, {}, { to: 'a' }))
    for (const id of [revoked.id, used.id]) expect(() => admin.update(id, { effect: 'deny' })).toThrowError(expect.objectContaining({ code: 'not_active' }))
    expect(() => admin.update('perm-999', { effect: 'deny' })).toThrowError(expect.objectContaining({ code: 'unknown_permission' }))
  })
})

describe('grant validation', () => {
  it.each([
    ['no effect', { platform: 'chat', capability: 'send' }],
    ['an unknown effect', { effect: 'permit', platform: 'chat', capability: 'send' }],
    ['no platform', { effect: 'deny' }],
    ['a platform in capitals', { effect: 'deny', platform: 'Chat' }],
    ['a capability with a space', { effect: 'deny', platform: 'chat', capability: 'send it' }],
    ['a scope that is not an object', { effect: 'deny', platform: 'chat', scope: 'bob' }],
    ['a nested scope value', { effect: 'deny', platform: 'chat', scope: { recipient: { id: 1 } } }],
    ['an array scope value', { effect: 'deny', platform: 'chat', scope: { recipient: ['bob'] } }],
    ['a NaN scope value', { effect: 'deny', platform: 'chat', scope: { room: NaN } }],
    ['a scope attribute with a bad name', { effect: 'deny', platform: 'chat', scope: { 'a b': 1 } }],
    ['an exact payload without a capability', { effect: 'deny', platform: 'chat', exact: { a: 1 } }],
    ['an unknown lifetime', { effect: 'deny', platform: 'chat', lifetime: 'forever' }],
    ['a one-time deny', { effect: 'deny', platform: 'chat', capability: 'send', lifetime: 'once' }],
    ['a one-time ask', { effect: 'ask', platform: 'chat', capability: 'send', lifetime: 'once' }],
    ['a caller-chosen id', { effect: 'deny', platform: 'chat', id: 'perm-1' }],
    ['a caller-chosen status', { effect: 'deny', platform: 'chat', status: 'active' }],
    ['a note that is not a string', { effect: 'deny', platform: 'chat', note: 5 }],
    ['nothing at all', null],
  ])('refuses %s and creates nothing', (_label, spec) => {
    const { admin } = createPermissions()
    expect(() => admin.grant(spec)).toThrow(PermissionError)
    expect(admin.list()).toEqual([])
  })

  it('approveOnce needs a "platform.capability" tool name', () => {
    const { admin } = createPermissions()
    expect(() => admin.approveOnce({ tool: 'nodot', args: {} })).toThrow(PermissionError)
  })
})

describe('what callers can and cannot reach', () => {
  it('rules handed out are frozen copies: editing one changes nothing', () => {
    const { admin, policy } = createPermissions()
    const rule = admin.grant(SEND_ALICE)
    expect(() => {
      rule.effect = 'deny'
    }).toThrow(TypeError)
    expect(() => {
      rule.scope.recipient = 'bob'
    }).toThrow(TypeError)
    expect(() => {
      admin.list()[0].status = 'revoked'
    }).toThrow(TypeError)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('allow')
  })

  it('the kernel-facing handle cannot create, change or list permissions', () => {
    const { policy } = createPermissions()
    for (const name of ['grant', 'update', 'revoke', 'approveOnce', 'list']) expect(policy[name]).toBeUndefined()
  })

  it('a decision is frozen: it cannot be flipped from ask to allow in place', () => {
    const { policy } = createPermissions()
    const d = decide(policy, TOOLS.send)
    expect(() => {
      d.verdict = 'allow'
    }).toThrow(TypeError)
  })
})

describe('the audit trail of permission changes', () => {
  it('records every grant, edit and revocation in the log, using the injected clock for created and updated times', () => {
    const log = createEventLog()
    const { admin } = createPermissions({ log, now: ticking() })
    const rule = admin.grant(SEND_ALICE)
    admin.update(rule.id, { scope: { recipient: 'bob' } })
    admin.revoke(rule.id)
    expect(log.events().map((e) => e.type)).toEqual(['permission.granted', 'permission.updated', 'permission.revoked'])
    expect(log.events()[0]).toMatchObject({ ruleId: rule.id, effect: 'allow', platform: 'chat', capability: 'send', scope: { recipient: 'alice' }, lifetime: 'persistent' })
    expect(admin.list()[0]).toMatchObject({ createdAt: 5001, updatedAt: 5003 })
  })

  it('creates no permission that cannot be recorded (no record, no permission)', () => {
    const { admin, policy } = createPermissions({ log: createEventLog({ capacity: 0 }) })
    expect(() => admin.grant(SEND_ALICE)).toThrow()
    expect(admin.list()).toEqual([])
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('ask')
  })

  it('never lets a full audit log block a revocation', () => {
    const { admin, policy } = createPermissions({ log: createEventLog({ capacity: 1 }) }) // room for the grant only
    const rule = admin.grant(SEND_ALICE)
    expect(admin.revoke(rule.id)).toBe(true)
    expect(verdict(policy, TOOLS.send, { recipient: 'alice' })).toBe('ask')
  })
})
