import { describe, expect, it } from 'vitest'
import { defaultsFor, mergeNamespace, normalizeNamespace } from './namespaces.js'
import { MemoryError } from './schema.js'

const codeOf = (fn) => {
  try {
    fn()
    return null
  } catch (e) {
    return e instanceof MemoryError ? e.code : `not a MemoryError: ${e}`
  }
}

describe('normalizeNamespace', () => {
  it('fills in the safe defaults: local-only, retrieved on demand, not writable by an assistant, labelled with its id', () => {
    expect(normalizeNamespace({ env: 'real', id: 'general' })).toEqual({ env: 'real', id: 'general', label: 'general', egress: 'local-only', inject: 'retrieved', assistantWritable: false })
  })

  it('keeps what the user chose', () => {
    const spec = { env: 'dummy', id: 'gmail', label: 'Gmail (test account)', egress: 'cloud-ok', inject: 'never', assistantWritable: true }
    expect(normalizeNamespace(spec)).toEqual(spec)
  })

  it('cleans the label like any stored text', () => {
    expect(normalizeNamespace({ env: 'real', id: 'a', label: '  My   notes\n' }).label).toBe('My notes')
  })

  it.each([
    ['no environment (there is no default one)', { id: 'x' }],
    ['an unknown environment', { env: 'prod', id: 'x' }],
    ['a bad id', { env: 'real', id: 'Bad Id' }],
    ['no id', { env: 'real' }],
    ['an unknown egress', { env: 'real', id: 'x', egress: 'everywhere' }],
    ['an unknown inject policy', { env: 'real', id: 'x', inject: 'always' }],
    ['a non-boolean assistantWritable', { env: 'real', id: 'x', assistantWritable: 'yes' }],
    ['a setting it does not know (a namespace cannot carry a trust level)', { env: 'real', id: 'x', trust: 'user' }],
    ['a label that is too long', { env: 'real', id: 'x', label: 'x'.repeat(61) }],
    ['a label that is not text', { env: 'real', id: 'x', label: 5 }],
    ['a label that looks like a credential', { env: 'real', id: 'x', label: 'password is hunter2!' }],
  ])('refuses %s', (_what, spec) => {
    expect(codeOf(() => normalizeNamespace(spec))).toBe(spec.env === undefined || spec.env === 'prod' ? 'invalid_env' : 'invalid_namespace')
  })

  it.each([null, 'general', [], 5, undefined])('refuses %j (a namespace is an object)', (spec) => {
    expect(codeOf(() => normalizeNamespace(spec))).toBe('invalid_namespace')
  })
})

describe('mergeNamespace', () => {
  const existing = normalizeNamespace({ env: 'real', id: 'general', egress: 'local-only', inject: 'retrieved' })

  it('changes only what the patch names and returns a whole, valid namespace', () => {
    expect(mergeNamespace(existing, { egress: 'cloud-ok' })).toEqual({ ...existing, egress: 'cloud-ok' })
    expect(mergeNamespace(existing, { label: 'Everything else', assistantWritable: true })).toEqual({ ...existing, label: 'Everything else', assistantWritable: true })
  })

  it('never moves a namespace to another environment or renames it (decision D8: one environment, for good)', () => {
    expect(codeOf(() => mergeNamespace(existing, { env: 'dummy' }))).toBe('invalid_namespace')
    expect(codeOf(() => mergeNamespace(existing, { id: 'other' }))).toBe('invalid_namespace')
    expect(codeOf(() => mergeNamespace(existing, { env: 'real' }))).toBe('invalid_namespace') // even "changing" it to what it is
  })

  it('refuses a patch that is not valid, and one with settings it does not know', () => {
    expect(codeOf(() => mergeNamespace(existing, { inject: 'always' }))).toBe('invalid_namespace')
    expect(codeOf(() => mergeNamespace(existing, { trust: 'user' }))).toBe('invalid_namespace')
  })
})

describe('defaultsFor', () => {
  it('gives profile, preferences and general, each private to this computer and none writable by an assistant', () => {
    const real = defaultsFor('real')
    expect(real.map((n) => n.id)).toEqual(['profile', 'preferences', 'general'])
    expect(real.map((n) => n.inject)).toEqual(['standing', 'standing', 'retrieved'])
    for (const n of real) expect(n).toMatchObject({ env: 'real', egress: 'local-only', assistantWritable: false })
  })

  it('gives the same set for the dummy environment, tagged dummy (they are separate namespaces, not shared ones)', () => {
    for (const n of defaultsFor('dummy')) expect(n.env).toBe('dummy')
  })

  it('needs an environment', () => {
    expect(codeOf(() => defaultsFor(undefined))).toBe('invalid_env')
  })
})
