import { describe, expect, it } from 'vitest'
import { buildManifest } from './manifest.js'

// The manifest (Phase 3.4, HANDOFF/05 "Assembly and budgets"): refs, drops with reasons, totals, a stable-prefix key and taint flags -
// the audit trail of one assemble() call. It never carries the recalled/standing TEXT itself, only refs and reasons, so it is cheap and
// safe to keep, print, or send elsewhere for debugging without exposing what a memory item actually says.

const chunk = (ref, over = {}) => ({ ref, tokens: 10, payload: ref, egress: 'local-only', ...over })

describe('refs: every item that actually made it into the package', () => {
  it('lists stable, recalled and history refs together', () => {
    const m = buildManifest({ locality: 'local', stable: [chunk('s1')], recalled: [chunk('r1')], history: [chunk('h1')], dropped: [], excluded: [], totals: {} })
    expect(m.refs).toEqual(['s1', 'r1', 'h1'])
  })

  it('never includes the item TEXT, only its ref', () => {
    const m = buildManifest({ locality: 'local', stable: [chunk('s1', { payload: 'a very secret fact' })], recalled: [], history: [], dropped: [], excluded: [], totals: {} })
    expect(JSON.stringify(m)).not.toContain('secret')
  })
})

describe('drops: filter-stage exclusions and budget-stage trims, merged into one list', () => {
  it('records a policy exclusion with its reason and stage', () => {
    const m = buildManifest({ locality: 'local', stable: [], recalled: [], history: [], dropped: [], excluded: [{ item: { id: 'm-9' }, reason: 'trust_external' }], totals: {} })
    expect(m.drops).toEqual([{ ref: 'm-9', reason: 'trust_external', stage: 'filter' }])
  })

  it('records a budget-stage drop with its section', () => {
    const m = buildManifest({ locality: 'local', stable: [], recalled: [], history: [], dropped: [{ ref: 'r5', section: 'recalled', reason: 'over_budget' }], excluded: [], totals: {} })
    expect(m.drops).toEqual([{ ref: 'r5', reason: 'over_budget', stage: 'budget', section: 'recalled' }])
  })

  it('an empty run has an empty drop list', () => {
    expect(buildManifest({ locality: 'local', stable: [], recalled: [], history: [], dropped: [], excluded: [], totals: {} }).drops).toEqual([])
  })
})

describe('stablePrefixKey: same stable content and tool list -> the same key, so a caller can tell when the prefix cache should hit', () => {
  it('is identical for two calls with the same stable refs and tools', () => {
    const a = buildManifest({ locality: 'local', stable: [chunk('s1'), chunk('s2')], recalled: [], history: [], dropped: [], excluded: [], totals: {}, toolNames: ['memory.search', 'memory.remember'] })
    const b = buildManifest({ locality: 'local', stable: [chunk('s1'), chunk('s2')], recalled: [], history: [], dropped: [], excluded: [], totals: {}, toolNames: ['memory.remember', 'memory.search'] }) // different order
    expect(a.stablePrefixKey).toBe(b.stablePrefixKey)
  })

  it('changes when the stable content changes', () => {
    const a = buildManifest({ locality: 'local', stable: [chunk('s1')], recalled: [], history: [], dropped: [], excluded: [], totals: {} })
    const b = buildManifest({ locality: 'local', stable: [chunk('s1'), chunk('s2')], recalled: [], history: [], dropped: [], excluded: [], totals: {} })
    expect(a.stablePrefixKey).not.toBe(b.stablePrefixKey)
  })

  it('does not depend on the recalled or history content at all (those are the volatile part)', () => {
    const a = buildManifest({ locality: 'local', stable: [chunk('s1')], recalled: [chunk('r1')], history: [], dropped: [], excluded: [], totals: {} })
    const b = buildManifest({ locality: 'local', stable: [chunk('s1')], recalled: [chunk('r9')], history: [chunk('h1')], dropped: [], excluded: [], totals: {} })
    expect(a.stablePrefixKey).toBe(b.stablePrefixKey)
  })
})

describe('taint: whether anything local-only-restricted is in this package', () => {
  it('flags local-only content when present', () => {
    const m = buildManifest({ locality: 'local', stable: [chunk('s1', { egress: 'local-only' })], recalled: [], history: [], dropped: [], excluded: [], totals: {} })
    expect(m.taint.localOnly).toBe(true)
  })

  it('is false when everything included is cloud-ok', () => {
    const m = buildManifest({ locality: 'local', stable: [chunk('s1', { egress: 'cloud-ok' })], recalled: [chunk('r1', { egress: 'cloud-ok' })], history: [], dropped: [], excluded: [], totals: {} })
    expect(m.taint.localOnly).toBe(false)
  })

  it('records which locality this package was assembled for', () => {
    expect(buildManifest({ locality: 'cloud', stable: [], recalled: [], history: [], dropped: [], excluded: [], totals: {} }).locality).toBe('cloud')
  })
})

describe('totals: passed through unchanged', () => {
  it('carries whatever totals it was given', () => {
    const totals = { systemTokens: 80, total: 900 }
    expect(buildManifest({ locality: 'local', stable: [], recalled: [], history: [], dropped: [], excluded: [], totals }).totals).toEqual(totals)
  })
})
