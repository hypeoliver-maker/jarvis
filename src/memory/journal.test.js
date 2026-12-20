import { describe, expect, it } from 'vitest'
import { canonical, encodeAll, encodeEntry, GENESIS, hash53, replay } from './journal.js'

// Sample entries. The expected values below are hand-derived literals or published vectors, never computed by the code under test.
const draft = (n, over = {}) => ({ at: 1000 + n, actor: { type: 'user' }, cause: 'test', op: 'item.create', id: `m-${n}`, rev: 1, data: { text: `note ${n}` }, ...over })
function journalOf(count) {
  let head = { seq: 0, hash: GENESIS }
  const lines = []
  for (let n = 1; n <= count; n++) {
    const written = encodeEntry(draft(n), head)
    lines.push(written.line)
    head = written.head
  }
  return { lines, head }
}

describe('hash53', () => {
  it('matches the published cyrb53 reference vectors (the hash must never change: it is written into every journal)', () => {
    expect(hash53('')).toBe('0bdcb81aee8d83') // cyrb53("") = 3338908027751811
    expect(hash53('a')).toBe('1c2ba782c97901') // cyrb53("a") = 7929297801672961
  })

  it('is always 14 lower-case hex characters', () => {
    for (const text of ['', 'a', 'æøå 😀', 'x'.repeat(1000)]) expect(hash53(text)).toMatch(/^[0-9a-f]{14}$/)
  })

  it('changes when one character changes or the order changes', () => {
    expect(hash53('note 1')).not.toBe(hash53('note 2'))
    expect(hash53('ab')).not.toBe(hash53('ba'))
  })
})

describe('canonical', () => {
  it('sorts keys at every depth and keeps array order', () => {
    expect(canonical({ b: 1, a: { d: [3, 2, 1], c: null } })).toBe('{"a":{"c":null,"d":[3,2,1]},"b":1}')
  })

  it('gives the same text for the same content whatever the key order', () => {
    expect(canonical({ x: 1, y: 2 })).toBe(canonical({ y: 2, x: 1 }))
  })

  it('drops undefined properties like JSON does, and keeps unicode as written', () => {
    expect(canonical({ a: undefined, b: 'æøå' })).toBe('{"b":"æøå"}')
    expect(canonical([undefined])).toBe('[null]')
  })

  it.each([['a function', () => 1], ['NaN', Number.NaN], ['Infinity', Number.POSITIVE_INFINITY], ['a bigint', 1n], ['a symbol', Symbol('x')]])('refuses %s: a journal only holds JSON', (_what, value) => {
    expect(() => canonical({ value })).toThrow(TypeError)
  })
})

describe('encodeEntry', () => {
  it('starts a chain at the genesis hash and links each entry to the one before', () => {
    const first = encodeEntry(draft(1), { seq: 0, hash: GENESIS })
    const second = encodeEntry(draft(2), first.head)
    expect(first.entry).toMatchObject({ v: 1, seq: 1, prev: GENESIS })
    expect(second.entry).toMatchObject({ seq: 2, prev: first.entry.hash })
    expect(second.head).toEqual({ seq: 2, hash: second.entry.hash })
  })

  it('writes one line of JSON that parses back to the entry', () => {
    const { entry, line } = encodeEntry(draft(1), { seq: 0, hash: GENESIS })
    expect(line).not.toMatch(/[\r\n]/)
    expect(JSON.parse(line)).toEqual(entry)
  })

  it('carries the environment of an entry at the top level, and it is part of what is hashed (editing it is noticed)', () => {
    const { entry, line } = encodeEntry(draft(1, { env: 'dummy' }), { seq: 0, hash: GENESIS })
    expect(entry.env).toBe('dummy')
    expect(replay([line]).entries[0].env).toBe('dummy')
    const tampered = line.replace('"env":"dummy"', '"env":"real"')
    expect(tampered).not.toBe(line)
    expect(replay([tampered]).quarantined).toEqual([{ index: 0, reason: 'hash_mismatch' }])
  })

  it.each([['op', { op: undefined }], ['actor', { actor: undefined }], ['at', { at: Number.NaN }]])('refuses a draft without a usable %s', (_field, over) => {
    expect(() => encodeEntry(draft(1, over), { seq: 0, hash: GENESIS })).toThrow(TypeError)
  })
})

describe('replay', () => {
  it('accepts an intact journal and returns its entries and its head', () => {
    const { lines, head } = journalOf(3)
    const result = replay(lines)
    expect(result.quarantined).toEqual([])
    expect(result.entries.map((e) => e.data.text)).toEqual(['note 1', 'note 2', 'note 3'])
    expect(result.head).toEqual(head)
  })

  it('an empty journal is fine: nothing is wrong and the chain starts from the genesis', () => {
    expect(replay([])).toEqual({ entries: [], quarantined: [], head: { seq: 0, hash: GENESIS } })
  })

  // Each kind of damage: where it is found (the first bad line), why, and that nothing at or after it is ever applied.
  const parsed = (line) => JSON.parse(line)
  it.each([
    ['a line edited by hand (the text changed, the hash did not)', (l) => (l[1] = l[1].replace('note 2', 'note X')), 1, 'hash_mismatch'],
    ['a line removed', (l) => l.splice(1, 1), 1, 'seq_gap'],
    ['a line duplicated', (l) => l.splice(2, 0, l[1]), 2, 'seq_gap'],
    ['two lines swapped', (l) => ([l[1], l[2]] = [l[2], l[1]]), 1, 'seq_gap'],
    ['a line that is not JSON', (l) => (l[1] = '{oops'), 1, 'unparsable'],
    ['a line that is JSON but not an entry', (l) => (l[1] = '[1,2]'), 1, 'not_an_entry'],
    ['an entry of a version this app does not know', (l) => (l[1] = JSON.stringify({ ...parsed(l[1]), v: 2 })), 1, 'unknown_version'],
    ['an entry without an operation', (l) => (l[1] = JSON.stringify({ ...parsed(l[1]), op: undefined })), 1, 'invalid_entry'],
    ['an entry that points at another predecessor, with a hash that is consistent with that', (l) => {
      const { hash, ...rest } = parsed(l[1])
      const wrong = { ...rest, prev: GENESIS }
      l[1] = JSON.stringify({ ...wrong, hash: hash53(`${GENESIS}\n${canonical(wrong)}`) })
    }, 1, 'chain_broken'],
  ])('finds %s at the first bad line and applies nothing from there on', (_what, damage, index, reason) => {
    const { lines } = journalOf(4)
    damage(lines)
    const result = replay(lines)
    expect(result.entries.map((e) => e.data.text)).toEqual(['note 1', 'note 2', 'note 3', 'note 4'].slice(0, index))
    expect(result.quarantined).toEqual(lines.map((_l, i) => ({ index: i, reason: i === index ? reason : 'after_damage' })).slice(index))
    expect(result.head.seq).toBe(index)
  })

  it('LIMIT, on purpose: anyone who can rewrite the whole file can forge a consistent chain (there is no secret), so it is tamper-EVIDENT, not tamper-proof', () => {
    const { lines } = journalOf(3)
    const entries = replay(lines).entries
    entries[1].data.text = 'forged'
    const forged = replay(encodeAll(entries))
    expect(forged.quarantined).toEqual([])
    expect(forged.entries[1].data.text).toBe('forged')
  })
})

describe('encodeAll', () => {
  it('re-chains entries into lines that verify, numbered from 1, keeping every other field', () => {
    const { lines } = journalOf(4)
    const kept = replay(lines).entries.filter((e) => e.data.text !== 'note 2')
    const rewritten = replay(encodeAll(kept))
    expect(rewritten.quarantined).toEqual([])
    expect(rewritten.entries.map((e) => [e.seq, e.id, e.at, e.data.text])).toEqual([[1, 'm-1', 1001, 'note 1'], [2, 'm-3', 1003, 'note 3'], [3, 'm-4', 1004, 'note 4']])
    expect(rewritten.head.seq).toBe(3)
  })

  it('an empty list gives no lines', () => {
    expect(encodeAll([])).toEqual([])
  })
})
