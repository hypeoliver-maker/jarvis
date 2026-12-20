import { describe, expect, it } from 'vitest'
import { assertSchema, canonical, validate } from './schema.js'

// Tool arguments come from a model, so they are untrusted data. validate() is the only thing that turns them into what a handler
// sees: it must reject anything the schema does not name, and hand back a fresh copy.
const SCHEMA = {
  type: 'object',
  properties: {
    to: { type: 'string', minLength: 1, maxLength: 5 },
    count: { type: 'integer', minimum: 1, maximum: 3 },
    ratio: { type: 'number' },
    mode: { type: 'string', enum: ['fast', 'slow'] },
    flags: { type: 'array', items: { type: 'boolean' }, maxItems: 2 },
    meta: { type: 'object', properties: { note: { type: 'string' } } },
  },
  required: ['to'],
}

describe('validate', () => {
  it('accepts a valid object and returns exactly its values', () => {
    const r = validate(SCHEMA, { to: 'abc', count: 2, ratio: 0.5, mode: 'fast', flags: [true, false], meta: { note: 'x' } })
    expect(r.ok).toBe(true)
    expect(r.value).toEqual({ to: 'abc', count: 2, ratio: 0.5, mode: 'fast', flags: [true, false], meta: { note: 'x' } })
  })

  it.each([
    ['a missing required property', {}, 'to'],
    ['a wrong type', { to: 5 }, 'to'],
    ['a string that is too short', { to: '' }, 'to'],
    ['a string that is too long', { to: 'abcdef' }, 'to'],
    ['a non-integer where an integer is expected', { to: 'a', count: 1.5 }, 'count'],
    ['a number below the minimum', { to: 'a', count: 0 }, 'count'],
    ['a number above the maximum', { to: 'a', count: 4 }, 'count'],
    ['a value outside the enum', { to: 'a', mode: 'medium' }, 'mode'],
    ['NaN', { to: 'a', ratio: NaN }, 'ratio'],
    ['Infinity', { to: 'a', ratio: Infinity }, 'ratio'],
    ['a wrong item type', { to: 'a', flags: ['yes'] }, 'flags'],
    ['too many items', { to: 'a', flags: [true, true, true] }, 'flags'],
    ['a wrong nested type', { to: 'a', meta: { note: 3 } }, 'note'],
  ])('rejects %s', (_label, input, field) => {
    const r = validate(SCHEMA, input)
    expect(r.ok).toBe(false)
    expect(r.errors.join(' ')).toContain(field)
  })

  it('rejects properties the schema does not name, also nested (no way to smuggle a field past a handler)', () => {
    expect(validate(SCHEMA, { to: 'a', approved: true }).ok).toBe(false)
    expect(validate(SCHEMA, { to: 'a', meta: { note: 'x', extra: 1 } }).ok).toBe(false)
  })

  it.each([['an array', []], ['null', null], ['a string', 'x'], ['a Map', new Map()], ['a class instance', new (class Foo {})()]])(
    'rejects %s where an object is expected',
    (_label, input) => {
      expect(validate(SCHEMA, input).ok).toBe(false)
    },
  )

  it('returns a copy: changing the input afterwards does not change the result', () => {
    const input = { to: 'a', flags: [true], meta: { note: 'x' } }
    const { value } = validate(SCHEMA, input)
    input.to = 'zzz'
    input.flags.push(false)
    input.meta.note = 'changed'
    expect(value).toEqual({ to: 'a', flags: [true], meta: { note: 'x' } })
  })

  it('rejects a __proto__ key that arrived through JSON.parse and pollutes nothing', () => {
    const evil = JSON.parse('{"to":"a","__proto__":{"admin":true}}')
    expect(validate(SCHEMA, evil).ok).toBe(false)
    expect({}.admin).toBeUndefined()
  })
})

describe('assertSchema', () => {
  it('accepts the schema used above', () => {
    expect(() => assertSchema(SCHEMA)).not.toThrow()
  })

  it.each([
    ['an unsupported keyword ($ref)', { type: 'object', properties: { a: { $ref: '#/x' } } }],
    ['an unsupported keyword (oneOf)', { type: 'object', properties: { a: { oneOf: [{ type: 'string' }] } } }],
    ['additionalProperties: true (unknown fields must always be refused)', { type: 'object', additionalProperties: true }],
    ['a top level that is not an object', { type: 'string' }],
    ['a property called __proto__', { type: 'object', properties: JSON.parse('{"__proto__":{"type":"string"}}') }],
    ['a required name that is not a property', { type: 'object', properties: { a: { type: 'string' } }, required: ['b'] }],
    ['an unknown type', { type: 'object', properties: { a: { type: 'date' } } }],
  ])('rejects %s', (_label, schema) => {
    expect(() => assertSchema(schema)).toThrow()
  })
})

describe('canonical', () => {
  it('is independent of key order and sorts nested keys', () => {
    expect(canonical({ b: 1, a: { d: [3, 2], c: 'x' } })).toBe('{"a":{"c":"x","d":[3,2]},"b":1}')
    expect(canonical({ a: { c: 'x', d: [3, 2] }, b: 1 })).toBe('{"a":{"c":"x","d":[3,2]},"b":1}')
  })

  it('keeps array order and tells 1 from "1" and null from a missing key', () => {
    expect(canonical([2, 1])).not.toBe(canonical([1, 2]))
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: '1' }))
    expect(canonical({ a: null })).not.toBe(canonical({}))
  })

  it.each([
    ['undefined', undefined],
    ['a function', () => 1],
    ['NaN', NaN],
    ['a class instance', new (class Foo {})()],
    ['a symbol', Symbol('s')],
  ])('refuses %s instead of guessing', (_label, value) => {
    expect(() => canonical({ a: value })).toThrow()
  })

  it('refuses a cyclic structure', () => {
    const a = {}
    a.self = a
    expect(() => canonical(a)).toThrow()
  })
})
