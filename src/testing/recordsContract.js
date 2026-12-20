import { describe, expect, it } from 'vitest'

// The contract every `platform.records` line store must keep, whatever it is backed by (memory, browser storage, a file in the Electron
// main process). Each adapter's own test file calls recordsContract(label, make) once. Test support: nothing here is production code.
//
// `make({ maxCollectionBytes })` returns a store (or a promise of one). Expected values are hand-derived literals, never computed by the
// code under test. Characters that are invisible or that JavaScript treats as line breaks are built from code points, never written out.

const BAD_NAMES = ['', 'A', 'a b', '../x', 'a/b', 'a\\b', 'a.b', '-a', '1a', 'a'.repeat(49), 'a\u0000b', 42, null, undefined, {}]
const GOOD_NAMES = ['a', 'memory', 'conv-c-abc123', 'a'.repeat(48)]

const rejection = (promise) => promise.then(() => null, (e) => e)

export function recordsContract(label, make) {
  describe(`records contract: ${label}`, () => {
    it('reads a collection nobody wrote as an empty list', async () => {
      const store = await make()
      expect(await store.readAll('nothing-here')).toEqual([])
    })

    it('returns appended lines in the order they were appended', async () => {
      const store = await make()
      await store.append('log', 'first')
      await store.append('log', 'second')
      await store.append('other', 'not mine')
      expect(await store.readAll('log')).toEqual(['first', 'second'])
      expect(await store.readAll('other')).toEqual(['not mine'])
    })

    it('keeps multi-byte text, quotes, backslashes and the JSON-legal line separators inside one line exactly', async () => {
      const store = await make()
      const separators = `has ${String.fromCharCode(0x2028)} and ${String.fromCharCode(0x2029)} inside`
      const tricky = ['æøå 😀 日本語', '{"a":"b\\"c","d":"e\\\\f"}', separators, '  leading and trailing spaces  ']
      for (const line of tricky) await store.append('log', line)
      expect(await store.readAll('log')).toEqual(tricky)
    })

    it.each(GOOD_NAMES)('accepts the collection name %j', async (name) => {
      const store = await make()
      await store.append(name, 'x')
      expect(await store.readAll(name)).toEqual(['x'])
    })

    it.each(BAD_NAMES.map((n) => [n]))('refuses the collection name %j in every operation and changes nothing', async (name) => {
      const store = await make()
      await store.append('safe', 'kept')
      for (const call of [() => store.append(name, 'x'), () => store.readAll(name), () => store.rewrite(name, ['x']), () => store.remove(name), () => store.size(name)]) {
        const error = await rejection(call())
        expect(error).toMatchObject({ name: 'RecordsError', code: 'invalid_collection' })
      }
      expect(await store.list()).toEqual(['safe'])
    })

    it.each([
      ['an empty line', '', 'invalid_line'],
      ['a line with a newline', 'a\nb', 'invalid_line'],
      ['a line with a carriage return', 'a\rb', 'invalid_line'],
      ['a number', 42, 'invalid_line'],
      ['undefined', undefined, 'invalid_line'],
      ['a line one byte over the limit', 'x'.repeat(65537), 'line_too_large'],
      ['a line under the byte limit in characters but over it in UTF-8 bytes', '€'.repeat(21846), 'line_too_large'],
    ])('refuses %s and writes nothing', async (_what, line, code) => {
      const store = await make()
      await store.append('log', 'kept')
      expect(await rejection(store.append('log', line))).toMatchObject({ name: 'RecordsError', code })
      expect(await store.readAll('log')).toEqual(['kept'])
    })

    it('accepts a line of exactly the byte limit', async () => {
      const store = await make()
      await store.append('log', 'x'.repeat(65536))
      expect((await store.readAll('log'))[0].length).toBe(65536)
    })

    it('rewrite replaces the whole content, and rewrite with no lines empties the collection but keeps it', async () => {
      const store = await make()
      await store.append('log', 'old 1')
      await store.append('log', 'old 2')
      await store.rewrite('log', ['new'])
      expect(await store.readAll('log')).toEqual(['new'])
      await store.rewrite('log', [])
      expect(await store.readAll('log')).toEqual([])
      expect(await store.list()).toEqual(['log'])
    })

    it('rewrite checks every line before it touches anything: one bad line changes nothing', async () => {
      const store = await make()
      await store.append('log', 'keep me')
      expect(await rejection(store.rewrite('log', ['fine', 'not\nfine']))).toMatchObject({ code: 'invalid_line' })
      expect(await rejection(store.rewrite('log', 'not an array'))).toMatchObject({ code: 'invalid_line' })
      expect(await store.readAll('log')).toEqual(['keep me'])
    })

    it('remove deletes the collection, and removing a missing one is not an error', async () => {
      const store = await make()
      await store.append('log', 'x')
      await store.remove('log')
      await store.remove('log')
      expect(await store.readAll('log')).toEqual([])
      expect(await store.list()).toEqual([])
    })

    it('size counts lines and UTF-8 bytes including one newline per line', async () => {
      const store = await make()
      expect(await store.size('log')).toEqual({ lines: 0, bytes: 0, torn: false })
      await store.append('log', 'abc') // 3 bytes + newline
      await store.append('log', 'é') // 2 bytes + newline
      expect(await store.size('log')).toEqual({ lines: 2, bytes: 7, torn: false })
    })

    it('lists the sorted names that start with the prefix, and only collections that exist', async () => {
      const store = await make()
      await store.append('conv-b', 'x')
      await store.append('conv-a', 'x')
      await store.append('memory', 'x')
      expect(await store.list()).toEqual(['conv-a', 'conv-b', 'memory'])
      expect(await store.list('conv-')).toEqual(['conv-a', 'conv-b'])
      expect(await store.list('zzz')).toEqual([])
      expect(await rejection(store.list('Bad Prefix'))).toMatchObject({ code: 'invalid_collection' })
    })

    it('refuses to grow a collection past its byte cap and leaves it exactly as it was', async () => {
      const store = await make({ maxCollectionBytes: 100 })
      await store.append('log', 'a'.repeat(40)) // 41 bytes
      await store.append('log', 'b'.repeat(40)) // 82 bytes
      expect(await rejection(store.append('log', 'c'.repeat(40)))).toMatchObject({ code: 'collection_full' }) // would be 123
      expect(await store.readAll('log')).toEqual(['a'.repeat(40), 'b'.repeat(40)])
      expect(await rejection(store.rewrite('log', ['d'.repeat(40), 'e'.repeat(40), 'f'.repeat(40)]))).toMatchObject({ code: 'collection_full' })
      expect(await store.readAll('log')).toEqual(['a'.repeat(40), 'b'.repeat(40)])
    })

    it('serialises concurrent appends: fifty parallel appends all land, in the order they were issued', async () => {
      const store = await make()
      await Promise.all(Array.from({ length: 50 }, (_, i) => store.append('log', `line-${i}`)))
      expect(await store.readAll('log')).toEqual(Array.from({ length: 50 }, (_, i) => `line-${i}`))
    })

    it('an append that races a rewrite never interleaves with it', async () => {
      const store = await make()
      await store.append('log', 'old')
      const results = await Promise.all([store.rewrite('log', ['a', 'b']), store.append('log', 'c'), store.rewrite('log', ['x']), store.append('log', 'y')])
      expect(results).toEqual([undefined, undefined, undefined, undefined])
      expect(await store.readAll('log')).toEqual(['x', 'y']) // issued order: rewrite, append, rewrite, append
    })
  })
}
