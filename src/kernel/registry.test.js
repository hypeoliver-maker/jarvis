import { describe, expect, it } from 'vitest'
import { createToolRegistry, handlerOf } from './registry.js'

// Kernel Decision #2: every kernel-visible operation has exactly one authority level, declared statically at registration.
// The breaks these tests catch: a missing level silently becoming "allowed", a tool re-registering itself at a lower level, the
// model-facing catalogue leaking the handler or the level, and a returned descriptor being editable.
const noteTool = (over = {}) => ({
  platform: 'notes',
  capability: 'read',
  authority: 'read',
  description: 'Reads one note.',
  params: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  run: () => 'the note',
  ...over,
})

describe('register', () => {
  it('registers an operation under platform.capability and returns a descriptor without the handler', () => {
    const registry = createToolRegistry()
    const d = registry.register(noteTool())
    expect(d).toMatchObject({ name: 'notes.read', platform: 'notes', capability: 'read', authority: 'read' })
    expect(d.run).toBeUndefined()
    expect(registry.has('notes.read')).toBe(true)
    expect(registry.has('notes.write')).toBe(false)
  })

  it.each([
    ['no authority level', { authority: undefined }],
    ['an unknown level', { authority: 'write' }],
    ['a level in capitals', { authority: 'READ' }],
    ['two levels at once', { authority: ['read', 'ask'] }],
    ['null', { authority: null }],
  ])('refuses %s (a missing level must never become "allowed")', (_label, over) => {
    expect(() => createToolRegistry().register(noteTool(over))).toThrow(/authority/)
  })

  it.each([
    ['an empty platform', { platform: '' }],
    ['a platform with a dot', { platform: 'no.tes' }],
    ['a platform in capitals', { platform: 'Notes' }],
    ['a capability with a space', { capability: 'read all' }],
    ['a missing capability', { capability: undefined }],
  ])('refuses %s', (_label, over) => {
    expect(() => createToolRegistry().register(noteTool(over))).toThrow()
  })

  it('refuses a handler or scope that is not a function', () => {
    expect(() => createToolRegistry().register(noteTool({ run: 'rm -rf' }))).toThrow(/run/)
    expect(() => createToolRegistry().register(noteTool({ scope: { recipient: 'to' } }))).toThrow(/scope/)
  })

  it('refuses a parameter schema outside the supported subset', () => {
    expect(() => createToolRegistry().register(noteTool({ params: { type: 'object', properties: { a: { $ref: '#/x' } } } }))).toThrow()
  })

  it('refuses a second registration under the same name, so a tool cannot replace its own level', () => {
    const registry = createToolRegistry()
    registry.register(noteTool({ authority: 'ask' }))
    expect(() => registry.register(noteTool({ authority: 'read' }))).toThrow(/already/)
    expect(registry.get('notes.read').authority).toBe('ask')
  })
})

describe('descriptors', () => {
  it('are frozen: the declared level cannot be changed afterwards through get() or list()', () => {
    const registry = createToolRegistry()
    registry.register(noteTool({ authority: 'ask' }))
    const d = registry.get('notes.read')
    expect(() => {
      d.authority = 'read'
    }).toThrow(TypeError)
    expect(() => {
      d.params.properties.extra = { type: 'string' }
    }).toThrow(TypeError)
    expect(registry.list()[0].authority).toBe('ask')
  })

  it('hide the handler and the scope function', () => {
    const registry = createToolRegistry()
    registry.register(noteTool({ scope: () => ({}) }))
    expect(Object.keys(registry.get('notes.read')).sort()).toEqual(['authority', 'capability', 'description', 'name', 'params', 'platform'])
  })
})

describe('describe (the catalogue a model sees)', () => {
  it('lists name, description and parameters only: no level, no handler', () => {
    const registry = createToolRegistry()
    registry.register(noteTool())
    registry.register(noteTool({ capability: 'delete', authority: 'execute', description: 'Deletes one note.' }))
    const catalogue = registry.describe(['notes.delete'])
    expect(catalogue).toEqual([{ name: 'notes.delete', description: 'Deletes one note.', params: noteTool().params }])
  })

  it('describes every tool when no names are given, and returns copies the caller may edit freely', () => {
    const registry = createToolRegistry()
    registry.register(noteTool())
    registry.describe()[0].params.properties.id.type = 'number'
    expect(registry.describe()[0].params.properties.id.type).toBe('string')
  })

  it('refuses a name that is not registered (a misconfigured agent must fail loudly)', () => {
    const registry = createToolRegistry()
    registry.register(noteTool())
    expect(() => registry.describe(['notes.read', 'notes.nope'])).toThrow(/notes\.nope/)
  })
})

describe('handlerOf (the gate is the only caller)', () => {
  it('returns the handler and scope function of a registered operation', () => {
    const registry = createToolRegistry()
    const scope = () => ({ id: 'n1' })
    registry.register(noteTool({ scope }))
    const h = handlerOf(registry, 'notes.read')
    expect(h.run({ id: 'a' })).toBe('the note')
    expect(h.scope).toBe(scope)
  })

  it('knows nothing about names registered in another registry or not at all', () => {
    const a = createToolRegistry()
    const b = createToolRegistry()
    a.register(noteTool())
    expect(handlerOf(b, 'notes.read')).toBeUndefined()
    expect(handlerOf(a, 'notes.nope')).toBeUndefined()
    expect(handlerOf({}, 'notes.read')).toBeUndefined()
  })
})
