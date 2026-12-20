import { describe, expect, it } from 'vitest'
import { eligibleItems, isEligible } from './policy.js'

// What may enter the context package at all, decided BEFORE any ranking (section 3 and 6 of the Phase 3.4 brief): the wrong environment,
// a never-inject namespace, an untrusted (external) provenance, an expired item, or - for a cloud-bound run - a local-only namespace,
// are excluded here, not scored low. A model's own request can never override any of this: these functions take no such parameter.

const ns = (id, over = {}) => ({ env: 'real', id, label: id, egress: 'local-only', inject: 'retrieved', assistantWritable: false, ...over })
const item = (over = {}) => ({ id: 'm-1', env: 'real', namespace: 'general', kind: 'fact', text: 'x', tags: [], status: 'active', rev: 1, trust: 'user', pinned: false, validUntil: null, createdAt: 0, updatedAt: 0, ...over })

describe('isEligible: the per-item rule policy.js applies before anything is ranked', () => {
  const namespaces = new Map([['general', ns('general')], ['secret', ns('secret', { inject: 'never' })], ['cloudok', ns('cloudok', { egress: 'cloud-ok' })]])

  it('an ordinary active, user-trusted item in a retrieved namespace is eligible for a local run', () => {
    expect(isEligible(item(), namespaces, { locality: 'local', now: 0 })).toEqual({ ok: true })
  })

  it('excludes a namespace marked never-inject, whatever the item', () => {
    expect(isEligible(item({ namespace: 'secret' }), namespaces, { locality: 'local', now: 0 })).toEqual({ ok: false, reason: 'namespace_never' })
  })

  it('excludes trust "external": never auto-injected (Phase 3 write-path 4)', () => {
    expect(isEligible(item({ trust: 'external' }), namespaces, { locality: 'local', now: 0 })).toEqual({ ok: false, reason: 'trust_external' })
  })

  it('allows trust "user", "user_approved" and "assistant"', () => {
    for (const trust of ['user', 'user_approved', 'assistant']) expect(isEligible(item({ trust }), namespaces, { locality: 'local', now: 0 }).ok).toBe(true)
  })

  it('excludes an expired item (validUntil in the past)', () => {
    expect(isEligible(item({ validUntil: 100 }), namespaces, { locality: 'local', now: 200 })).toEqual({ ok: false, reason: 'expired' })
  })

  it('an item whose validUntil has not yet arrived is still eligible', () => {
    expect(isEligible(item({ validUntil: 300 }), namespaces, { locality: 'local', now: 200 }).ok).toBe(true)
  })

  it('excludes a local-only namespace\'s item when the run is cloud-bound', () => {
    expect(isEligible(item({ namespace: 'general' }), namespaces, { locality: 'cloud', now: 0 })).toEqual({ ok: false, reason: 'egress_local_only' })
  })

  it('a cloud-ok namespace\'s item is eligible for a cloud-bound run', () => {
    expect(isEligible(item({ namespace: 'cloudok' }), namespaces, { locality: 'cloud', now: 0 }).ok).toBe(true)
  })

  it('a namespace egress restriction never applies to a local run', () => {
    expect(isEligible(item({ namespace: 'general' }), namespaces, { locality: 'local', now: 0 }).ok).toBe(true)
  })

  it('excludes an item whose namespace is not in the given policy map at all (defensive: unknown namespace)', () => {
    expect(isEligible(item({ namespace: 'ghost' }), namespaces, { locality: 'local', now: 0 })).toEqual({ ok: false, reason: 'unknown_namespace' })
  })

  it('excludes an item that is not active (defensive - callers should already filter this, but policy.js never trusts that)', () => {
    expect(isEligible(item({ status: 'deleted' }), namespaces, { locality: 'local', now: 0 })).toEqual({ ok: false, reason: 'status_inactive' })
  })

  it('a model\'s wish to include something is not a parameter these functions even accept: there is no override', () => {
    expect(isEligible.length).toBeLessThanOrEqual(3)
  })
})

describe('eligibleItems: filters a whole list, keeping the eligible ones and reporting why the rest were dropped', () => {
  const namespaces = new Map([['general', ns('general')], ['secret', ns('secret', { inject: 'never' })]])

  it('separates eligible items from excluded ones, each with a reason', () => {
    const items = [item({ id: 'm-1' }), item({ id: 'm-2', namespace: 'secret' }), item({ id: 'm-3', trust: 'external' })]
    const { eligible, excluded } = eligibleItems(items, namespaces, { locality: 'local', now: 0 })
    expect(eligible.map((i) => i.id)).toEqual(['m-1'])
    expect(excluded).toEqual([{ item: items[1], reason: 'namespace_never' }, { item: items[2], reason: 'trust_external' }])
  })

  it('defensively drops an item from a different environment even if one slipped into the list', () => {
    const items = [item({ id: 'm-1', env: 'real' }), item({ id: 'm-2', env: 'dummy' })]
    const { eligible, excluded } = eligibleItems(items, namespaces, { locality: 'local', now: 0, env: 'real' })
    expect(eligible.map((i) => i.id)).toEqual(['m-1'])
    expect(excluded).toEqual([{ item: items[1], reason: 'wrong_environment' }])
  })

  it('an empty list yields an empty result, not a throw', () => {
    expect(eligibleItems([], namespaces, { locality: 'local', now: 0 })).toEqual({ eligible: [], excluded: [] })
  })
})
