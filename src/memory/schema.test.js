import { describe, expect, it } from 'vitest'
import { isEnv, isNamespaceId, MemoryError, parseRef, refOf, requireEnv } from './schema.js'

describe('environments (decision D8: real and dummy are separate worlds)', () => {
  it.each([['real', true], ['dummy', true], ['REAL', false], ['staging', false], ['', false], [undefined, false], [null, false], [1, false]])('isEnv(%j) is %s', (value, expected) => {
    expect(isEnv(value)).toBe(expected)
  })

  it('requireEnv hands back a valid environment and throws invalid_env for anything else (there is no default environment)', () => {
    expect(requireEnv('dummy')).toBe('dummy')
    for (const bad of [undefined, null, '', 'Real', 'test', 0]) {
      expect(() => requireEnv(bad)).toThrow(MemoryError)
      try {
        requireEnv(bad)
      } catch (e) {
        expect(e.code).toBe('invalid_env')
      }
    }
  })
})

describe('namespace ids', () => {
  it.each([['general', true], ['a', true], ['gmail-work', true], ['a'.repeat(40), true], ['a'.repeat(41), false], ['', false], ['Upper', false], ['1abc', false], ['a b', false], ['a/b', false], ['a_b', false], ['-a', false], [42, false], [undefined, false]])('isNamespaceId(%j) is %s', (value, expected) => {
    expect(isNamespaceId(value)).toBe(expected)
  })
})

describe('refs: the id@revision a model sees and cites', () => {
  it('builds and parses a ref', () => {
    expect(refOf('m-7k2f', 3)).toBe('m-7k2f@3')
    expect(parseRef('m-7k2f@3')).toEqual({ id: 'm-7k2f', rev: 3 })
    expect(parseRef('m-lz4k2x9a-7f3q@12')).toEqual({ id: 'm-lz4k2x9a-7f3q', rev: 12 })
  })

  it.each(['m-7k2f', '@3', 'm-7k2f@', 'm-7k2f@0', 'm-7k2f@-1', 'm-7k2f@1.5', 'M-7K2F@3', 'm@3', 'm-7k2f@3@4', 'm-7k2f@1000000', ' m-7k2f@3', 'm-7k2f@ 3', '', 42, null, undefined, {}])('refuses %j', (bad) => {
    expect(parseRef(bad)).toBeNull()
  })
})

describe('MemoryError', () => {
  it('carries a machine-readable code and optional details (for example the revision a caller should have used)', () => {
    const error = new MemoryError('stale_revision', 'that item changed', { currentRev: 4 })
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ name: 'MemoryError', code: 'stale_revision', message: 'that item changed', details: { currentRev: 4 } })
    expect(new MemoryError('x', 'y').details).toEqual({})
  })
})
