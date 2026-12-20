// A deliberately small JSON-Schema subset for tool arguments (the project has no runtime dependencies; HANDOFF/05 section 10).
// Arguments come from a model, so they are untrusted data: an object accepts ONLY the properties its schema names, and validate()
// returns a fresh copy, so nothing the model sent by reference can change afterwards.

const TYPES = new Set(['object', 'string', 'number', 'integer', 'boolean', 'array', 'null'])
const KEYWORDS = new Set(['type', 'description', 'properties', 'required', 'additionalProperties', 'enum', 'minLength', 'maxLength', 'minimum', 'maximum', 'items', 'minItems', 'maxItems'])
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_DEPTH = 8
const MAX_ERRORS = 10

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v))
const isCount = (n) => Number.isInteger(n) && n >= 0

/** Throws a TypeError when a schema uses anything outside the supported subset (registration time, so a typo can never fail open). */
export function assertSchema(schema, path = 'schema', depth = 0) {
  const fail = (message) => {
    throw new TypeError(`${path}: ${message}`)
  }
  if (depth > MAX_DEPTH) fail('nested too deeply')
  if (!isPlainObject(schema)) fail('must be an object')
  for (const key of Object.keys(schema)) if (!KEYWORDS.has(key)) fail(`unsupported keyword "${key}"`)
  if (!TYPES.has(schema.type)) fail(`unknown type "${schema.type}"`)
  if (depth === 0 && schema.type !== 'object') fail('the top level must be an object')
  if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) fail('additionalProperties can only be false: unknown fields are always refused')
  if (schema.properties !== undefined) {
    if (schema.type !== 'object' || !isPlainObject(schema.properties)) fail('properties belong to an object schema and must be an object')
    for (const [name, sub] of Object.entries(schema.properties)) {
      if (UNSAFE_KEYS.has(name)) fail(`property name "${name}" is not allowed`)
      assertSchema(sub, `${path}.${name}`, depth + 1)
    }
  }
  if (schema.required !== undefined) {
    const known = schema.properties ?? {}
    if (!Array.isArray(schema.required) || schema.required.some((name) => !Object.hasOwn(known, name))) fail('required must list declared properties')
  }
  if (schema.items !== undefined) {
    if (schema.type !== 'array') fail('items belong to an array schema')
    assertSchema(schema.items, `${path}[]`, depth + 1)
  }
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.length || schema.enum.some((e) => e !== null && typeof e === 'object'))) fail('enum must be a non-empty list of plain values')
  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems']) if (schema[key] !== undefined && !isCount(schema[key])) fail(`${key} must be a non-negative integer`)
  for (const key of ['minimum', 'maximum']) if (schema[key] !== undefined && !Number.isFinite(schema[key])) fail(`${key} must be a number`)
}

/**
 * Checks untrusted data against a schema.
 * @returns {{ ok: true, value: any, errors: [] } | { ok: false, errors: string[] }} `value` is a fresh copy holding only what the schema names
 */
export function validate(schema, input, path = 'args') {
  const errors = []
  const err = (where, message) => {
    if (errors.length < MAX_ERRORS) errors.push(`${where}: ${message}`)
  }
  const walk = (s, v, where) => {
    if (s.enum && !s.enum.includes(v)) err(where, 'is not one of the allowed values')
    switch (s.type) {
      case 'object': {
        if (!isPlainObject(v)) return void err(where, 'expected an object')
        const known = s.properties ?? {}
        for (const key of Object.keys(v)) if (!Object.hasOwn(known, key)) err(`${where}.${key}`, 'is not an accepted property')
        for (const key of s.required ?? []) if (!Object.hasOwn(v, key)) err(`${where}.${key}`, 'is required')
        const out = {}
        for (const [key, sub] of Object.entries(known)) if (Object.hasOwn(v, key)) out[key] = walk(sub, v[key], `${where}.${key}`)
        return out
      }
      case 'string':
        if (typeof v !== 'string') return void err(where, 'expected a string')
        if (s.minLength !== undefined && v.length < s.minLength) err(where, `must have at least ${s.minLength} characters`)
        if (s.maxLength !== undefined && v.length > s.maxLength) err(where, `must have at most ${s.maxLength} characters`)
        return v
      case 'number':
      case 'integer':
        if (typeof v !== 'number' || !Number.isFinite(v)) return void err(where, 'expected a finite number')
        if (s.type === 'integer' && !Number.isInteger(v)) err(where, 'expected an integer')
        if (s.minimum !== undefined && v < s.minimum) err(where, `must be at least ${s.minimum}`)
        if (s.maximum !== undefined && v > s.maximum) err(where, `must be at most ${s.maximum}`)
        return v
      case 'boolean':
        if (typeof v !== 'boolean') err(where, 'expected a boolean')
        return v
      case 'null':
        if (v !== null) err(where, 'expected null')
        return v
      case 'array':
        if (!Array.isArray(v)) return void err(where, 'expected an array')
        if (s.minItems !== undefined && v.length < s.minItems) err(where, `must have at least ${s.minItems} items`)
        if (s.maxItems !== undefined && v.length > s.maxItems) err(where, `must have at most ${s.maxItems} items`)
        return s.items ? v.map((item, i) => walk(s.items, item, `${where}[${i}]`)) : v.slice()
      default:
        return void err(where, `unsupported type "${s.type}"`)
    }
  }
  const value = walk(schema, input, path)
  return errors.length ? { ok: false, errors } : { ok: true, value, errors }
}

/** A stable JSON text for plain data: object keys sorted, so two equal payloads always give the same string. Throws on anything JSON cannot carry. */
export function canonical(value) {
  const open = new Set()
  const walk = (v) => {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v)
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new TypeError('canonical: not a finite number')
      return JSON.stringify(v)
    }
    const isArray = Array.isArray(v)
    if (!isArray && !isPlainObject(v)) throw new TypeError(`canonical: unsupported value (${typeof v})`)
    if (open.has(v)) throw new TypeError('canonical: cyclic structure')
    open.add(v)
    const text = isArray ? `[${v.map(walk).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${walk(v[k])}`).join(',')}}`
    open.delete(v)
    return text
  }
  return walk(value)
}
