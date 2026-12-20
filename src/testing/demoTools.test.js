import { describe, expect, it } from 'vitest'
import { createToolRegistry } from '../kernel/index.js'
import { createDemoTools, DEMO_TOOL_NAMES, demoAgent } from './demoTools.js'

// The demo tools are what a real model is pointed at in the Phase 2 proof, so they must be harmless by construction (in memory only)
// and classified exactly as the plan says: echo READ, note_add ASK, notes_wipe EXECUTE.
const registered = () => {
  const demo = createDemoTools()
  const registry = createToolRegistry()
  demo.defs.forEach((d) => registry.register(d))
  return { demo, registry }
}

describe('demo tools', () => {
  it('register under demo.echo (READ), demo.note_add (ASK) and demo.notes_wipe (EXECUTE)', () => {
    const { registry } = registered()
    expect(registry.list().map((t) => [t.name, t.authority])).toEqual([
      ['demo.echo', 'read'],
      ['demo.note_add', 'ask'],
      ['demo.notes_wipe', 'execute'],
    ])
    expect(DEMO_TOOL_NAMES).toEqual(['demo.echo', 'demo.note_add', 'demo.notes_wipe'])
  })

  it('only ever touch their own in-memory notebook, and record each call', () => {
    const demo = createDemoTools()
    const [echo, add, wipe] = demo.defs.map((d) => d.run)
    expect(echo({ text: 'hello' })).toBe('hello')
    expect(add({ text: 'buy milk' })).toMatch(/buy milk/)
    add({ text: 'call mum' })
    expect(demo.state.notes).toEqual(['buy milk', 'call mum'])
    expect(wipe({})).toBe('Deleted 2 notes.')
    expect(demo.state.notes).toEqual([])
    expect(demo.state.calls).toEqual({ echo: ['hello'], note_add: ['buy milk', 'call mum'], notes_wipe: [2] })
  })

  it('give every createDemoTools() call its own notebook (no state shared between tests or runs)', () => {
    const a = createDemoTools()
    const b = createDemoTools()
    a.defs[1].run({ text: 'only in a' })
    expect(b.state.notes).toEqual([])
  })

  it('come with an agent spec that lists exactly those tools', () => {
    expect(demoAgent().tools).toEqual(DEMO_TOOL_NAMES)
    expect(demoAgent({ maxModelCalls: 2 })).toMatchObject({ id: 'demo-agent', maxModelCalls: 2 })
  })
})
