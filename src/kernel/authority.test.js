import { describe, expect, it } from 'vitest'
import { defaultVerdict, isLevel } from './authority.js'

// Kernel Decision #1: READ and ANALYZE are allowed, ASK needs the user's approval, EXECUTE is blocked.
// The break these tests catch: a swapped branch, or an unknown level falling through to "allowed".
describe('defaultVerdict', () => {
  it.each([
    ['read', 'allow'],
    ['analyze', 'allow'],
    ['ask', 'ask'],
    ['execute', 'deny'],
  ])('%s -> %s', (level, verdict) => {
    expect(defaultVerdict(level)).toBe(verdict)
  })

  it.each([undefined, null, '', 'READ', 'write', 'Execute', 42, ['read'], { level: 'read' }])('fails closed for %j', (level) => {
    expect(defaultVerdict(level)).toBe('deny')
  })
})

describe('isLevel', () => {
  it('accepts exactly the four levels, spelled in lower case', () => {
    expect(['read', 'analyze', 'ask', 'execute'].map(isLevel)).toEqual([true, true, true, true])
    expect(['READ', 'write', '', undefined, ['read']].map(isLevel)).toEqual([false, false, false, false, false])
  })
})
