import { describe, expect, it } from 'vitest'
import { createEventLog, EventLogError } from './events.js'

// The event log is the in-memory audit trail (Kernel Decision #3). Its job is to be a record nobody can quietly edit or overflow:
// an action may only run after its event is IN the log, so a log that drops, rewrites or half-writes entries would void that rule.
const ticking = () => {
  let t = 1000
  return () => (t += 10)
}

describe('createEventLog', () => {
  it('numbers events from 1 and stamps them with the injected clock', () => {
    const log = createEventLog({ now: ticking() })
    const a = log.record({ type: 'run.started', runId: 'r1' })
    const b = log.record({ type: 'run.finished', runId: 'r1', status: 'final' })
    expect([a.seq, a.at, b.seq, b.at]).toEqual([1, 1010, 2, 1020])
    expect(log.events().map((e) => e.type)).toEqual(['run.started', 'run.finished'])
  })

  it('does not let the caller choose seq or at', () => {
    const log = createEventLog({ now: ticking() })
    const e = log.record({ type: 'run.started', seq: 999, at: 1 })
    expect([e.seq, e.at]).toEqual([1, 1010])
  })

  it('stores a frozen copy: editing the original or the recorded event afterwards changes nothing', () => {
    const log = createEventLog()
    const original = { type: 'tool.requested', callId: 'c1', args: { to: 'a' } }
    const recorded = log.record(original)
    original.args.to = 'zzz'
    original.callId = 'other'
    expect(log.events()[0].args).toEqual({ to: 'a' })
    expect(log.events()[0].callId).toBe('c1')
    expect(() => {
      recorded.args.to = 'b'
    }).toThrow(TypeError)
    expect(() => {
      recorded.extra = 1
    }).toThrow(TypeError)
  })

  it('events() is a snapshot: changing the returned array does not change the log', () => {
    const log = createEventLog()
    log.record({ type: 'run.started' })
    log.events().pop()
    expect(log.events()).toHaveLength(1)
  })

  it.each([
    ['an unknown type', { type: 'tool.hacked' }],
    ['no type', {}],
    ['a non-object', 'run.started'],
    ['null', null],
  ])('refuses %s and records nothing', (_label, event) => {
    const log = createEventLog()
    expect(() => log.record(event)).toThrow(EventLogError)
    expect(log.size).toBe(0)
  })

  it('refuses a payload JSON cannot carry (a cycle, a BigInt) and records nothing', () => {
    const log = createEventLog()
    const cyclic = {}
    cyclic.self = cyclic
    expect(() => log.record({ type: 'tool.requested', args: cyclic })).toThrow(EventLogError)
    expect(() => log.record({ type: 'tool.requested', args: 10n })).toThrow(EventLogError)
    expect(log.size).toBe(0)
  })

  it('refuses to record when the clock fails, rather than storing an event with no time', () => {
    const log = createEventLog({
      now: () => {
        throw new Error('clock down')
      },
    })
    expect(() => log.record({ type: 'run.started' })).toThrow(EventLogError)
    expect(log.size).toBe(0)
  })

  it('when full it refuses new events with log_full and keeps every earlier one (an audit log never drops entries)', () => {
    const log = createEventLog({ capacity: 2 })
    log.record({ type: 'run.started', runId: 'a' })
    log.record({ type: 'run.started', runId: 'b' })
    expect(() => log.record({ type: 'run.started', runId: 'c' })).toThrowError(expect.objectContaining({ code: 'log_full' }))
    expect(log.events().map((e) => e.runId)).toEqual(['a', 'b'])
    expect(log.size).toBe(2)
  })
})

describe('subscribe', () => {
  it('notifies subscribers in order, only after the event is stored, and a failing subscriber changes nothing', () => {
    const log = createEventLog()
    const seen = []
    log.subscribe((e) => seen.push([e.type, log.events().length]))
    log.subscribe(() => {
      throw new Error('a broken listener')
    })
    log.subscribe((e) => seen.push(['third', e.seq]))
    expect(() => log.record({ type: 'run.started' })).not.toThrow()
    expect(seen).toEqual([
      ['run.started', 1],
      ['third', 1],
    ])
    expect(log.events()).toHaveLength(1)
  })

  it('unsubscribe stops delivery', () => {
    const log = createEventLog()
    const seen = []
    const off = log.subscribe((e) => seen.push(e.seq))
    log.record({ type: 'run.started' })
    off()
    log.record({ type: 'run.started' })
    expect(seen).toEqual([1])
  })
})
