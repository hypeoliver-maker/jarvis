import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createMemoryRecords } from '../src/platform/records.js'
import { recordsContract } from '../src/testing/recordsContract.js'
import { createRecordsIpc, createRecordsStore } from './records.mjs'

// The real thing: files in a temporary folder. Each test gets its own folder, removed afterwards.
const made = []
const scratch = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-records-'))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
})

recordsContract('file store', (options) => createRecordsStore({ dir: path.join(scratch(), 'records'), ...options }))

const base64 = { encode: (line) => Buffer.from(line, 'utf8').toString('base64'), decode: (text) => Buffer.from(text, 'base64').toString('utf8') }
const code = (promise) => promise.then(() => null, (e) => e.code)

describe('file store', () => {
  it('keeps one plain .jsonl file per collection, one line each', async () => {
    const dir = path.join(scratch(), 'records')
    const store = createRecordsStore({ dir })
    await store.append('log', 'one')
    await store.append('log', 'two')
    expect(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8')).toBe('one\ntwo\n')
  })

  it('what one store instance wrote, a new one over the same folder reads (it survives a restart)', async () => {
    const dir = path.join(scratch(), 'records')
    await createRecordsStore({ dir }).append('log', 'before the restart')
    expect(await createRecordsStore({ dir }).readAll('log')).toEqual(['before the restart'])
  })

  it('never returns a cut-off last line, reports it as torn, and drops it on the next append instead of gluing onto it', async () => {
    const dir = path.join(scratch(), 'records')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'log.jsonl')
    fs.writeFileSync(file, 'a\nb\nhalf a li')
    const store = createRecordsStore({ dir })
    expect(await store.readAll('log')).toEqual(['a', 'b'])
    expect(await store.size('log')).toEqual({ lines: 2, bytes: 4, torn: true })
    await store.append('log', 'c')
    expect(fs.readFileSync(file, 'utf8')).toBe('a\nb\nc\n')
    expect(await store.size('log')).toEqual({ lines: 3, bytes: 6, torn: false })
  })

  it('a file that is nothing but a cut-off line reads as empty and is healed by the next append', async () => {
    const dir = path.join(scratch(), 'records')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'log.jsonl')
    fs.writeFileSync(file, 'half')
    const store = createRecordsStore({ dir })
    expect(await store.readAll('log')).toEqual([])
    await store.append('log', 'x')
    expect(fs.readFileSync(file, 'utf8')).toBe('x\n')
  })

  it('a leftover temporary file from a crashed rewrite changes nothing and is replaced by the next rewrite', async () => {
    const dir = path.join(scratch(), 'records')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'log.jsonl'), 'old\n')
    fs.writeFileSync(path.join(dir, 'log.jsonl.tmp'), 'half-written garbage')
    const store = createRecordsStore({ dir })
    expect(await store.readAll('log')).toEqual(['old'])
    expect(await store.list()).toEqual(['log'])
    await store.rewrite('log', ['new'])
    expect(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8')).toBe('new\n')
    expect(fs.existsSync(path.join(dir, 'log.jsonl.tmp'))).toBe(false)
  })

  it('lists only collections: files that are not valid collection files, and folders, are ignored', async () => {
    const dir = path.join(scratch(), 'records')
    fs.mkdirSync(path.join(dir, 'sub.jsonl'), { recursive: true })
    for (const name of ['notes.txt', 'Upper.jsonl', 'has space.jsonl', 'good.jsonl']) fs.writeFileSync(path.join(dir, name), 'x\n')
    expect(await createRecordsStore({ dir }).list()).toEqual(['good'])
  })

  it('remove deletes the file', async () => {
    const dir = path.join(scratch(), 'records')
    const store = createRecordsStore({ dir })
    await store.append('log', 'x')
    await store.remove('log')
    expect(fs.existsSync(path.join(dir, 'log.jsonl'))).toBe(false)
  })

  it('reports a folder it cannot write to as io_error, and leaves no half-made state', async () => {
    const blocker = path.join(scratch(), 'a-file')
    fs.writeFileSync(blocker, 'not a folder')
    const store = createRecordsStore({ dir: path.join(blocker, 'records') })
    expect(await code(store.append('log', 'x'))).toBe('io_error')
    expect(await code(store.rewrite('log', ['x']))).toBe('io_error')
  })
})

describe('file store: the encryption seam (plaintext in v1, decision D6)', () => {
  it('without a codec the file holds the text as written', async () => {
    const dir = path.join(scratch(), 'records')
    await createRecordsStore({ dir }).append('log', 'a plain note')
    expect(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8')).toContain('a plain note')
  })

  it('with a codec, every line is stored encoded and read back decoded, and the plain text is nowhere in the file', async () => {
    const dir = path.join(scratch(), 'records')
    const store = createRecordsStore({ dir, codec: base64 })
    await store.append('log', 'secret note')
    await store.rewrite('other', ['secret two'])
    expect(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8')).toBe('c2VjcmV0IG5vdGU=\n')
    expect(fs.readFileSync(path.join(dir, 'other.jsonl'), 'utf8')).not.toContain('secret')
    expect(await store.readAll('log')).toEqual(['secret note'])
    expect(await store.readAll('other')).toEqual(['secret two'])
  })

  it('checks the encoded line, not the plain one: a codec that adds a line break, or grows a line past the limit, is refused', async () => {
    const dir = path.join(scratch(), 'records')
    const breaks = createRecordsStore({ dir, codec: { encode: (line) => `${line}\n`, decode: (text) => text } })
    expect(await code(breaks.append('log', 'x'))).toBe('invalid_line')
    const grows = createRecordsStore({ dir, codec: { encode: (line) => line.repeat(20_000), decode: (text) => text } })
    expect(await code(grows.append('log', 'abcd'))).toBe('line_too_large')
    expect(fs.existsSync(path.join(dir, 'log.jsonl'))).toBe(false)
  })

  it('a line the codec cannot decode fails the read loudly and leaves the file alone', async () => {
    const dir = path.join(scratch(), 'records')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'log.jsonl'), 'c2VjcmV0IG5vdGU=\nnot base64 at all !!!\n')
    const strict = { encode: base64.encode, decode: (text) => { if (!/^[A-Za-z0-9+/=]+$/.test(text)) throw new Error('not encoded by us'); return base64.decode(text) } }
    const store = createRecordsStore({ dir, codec: strict })
    expect(await code(store.readAll('log'))).toBe('undecodable_line')
    expect(fs.readFileSync(path.join(dir, 'log.jsonl'), 'utf8')).toBe('c2VjcmV0IG5vdGU=\nnot base64 at all !!!\n')
  })

  it('the byte cap counts what is really stored (the encoded size)', async () => {
    const dir = path.join(scratch(), 'records')
    const store = createRecordsStore({ dir, codec: base64, maxCollectionBytes: 40 })
    await store.append('log', 'x'.repeat(12)) // base64 = 16 chars + newline = 17 bytes
    await store.append('log', 'y'.repeat(12)) // 34 bytes
    expect(await code(store.append('log', 'z'.repeat(12)))).toBe('collection_full') // 51 stored bytes, only 36 plain
    expect(await store.readAll('log')).toEqual(['x'.repeat(12), 'y'.repeat(12)])
  })
})

// What main.mjs registers as records:* IPC handlers. The renderer is untrusted: every argument is checked here, and a handler answers
// with an envelope instead of throwing (an exception across IPC would surface as a vague renderer error).
describe('records IPC handlers', () => {
  it('offers exactly the six records:* channels and nothing else (a new privileged channel must be a deliberate change)', () => {
    expect(Object.keys(createRecordsIpc(createMemoryRecords())).sort()).toEqual(['records:append', 'records:list', 'records:read', 'records:remove', 'records:rewrite', 'records:size'])
  })

  it('answers success with { ok: true, value } and the store really changed', async () => {
    const store = createMemoryRecords()
    const ipc = createRecordsIpc(store)
    expect(await ipc['records:append']('log', 'one')).toEqual({ ok: true, value: undefined })
    expect(await ipc['records:read']('log')).toEqual({ ok: true, value: ['one'] })
    expect(await ipc['records:rewrite']('log', ['a', 'b'])).toEqual({ ok: true, value: undefined })
    expect(await ipc['records:size']('log')).toEqual({ ok: true, value: { lines: 2, bytes: 4, torn: false } })
    expect(await ipc['records:list']('')).toEqual({ ok: true, value: ['log'] })
    expect(await ipc['records:remove']('log')).toEqual({ ok: true, value: undefined })
    expect(await store.readAll('log')).toEqual([])
  })

  it('a refusal carries its code and message instead of throwing', async () => {
    const ipc = createRecordsIpc(createMemoryRecords())
    expect(await ipc['records:append']('Bad Name', 'x')).toMatchObject({ ok: false, code: 'invalid_collection' })
    expect(await ipc['records:append']('log', 'a\nb')).toMatchObject({ ok: false, code: 'invalid_line' })
  })

  it('checks what an untrusted renderer sends: wrong types never reach the store', async () => {
    const calls = []
    const spy = new Proxy({}, { get: (_t, method) => async (...args) => (calls.push([method, args]), undefined) })
    const ipc = createRecordsIpc(spy)
    for (const [channel, args] of [
      ['records:append', [{}, 'x']],
      ['records:append', ['log', ['x']]],
      ['records:rewrite', ['log', 'not an array']],
      ['records:rewrite', ['log', [1, 2]]],
      ['records:read', [42]],
      ['records:remove', [null]],
      ['records:size', [undefined]],
      ['records:list', [42]],
    ]) expect(await ipc[channel](...args)).toMatchObject({ ok: false }, channel)
    expect(calls).toEqual([])
  })

  it('a failure that is not a records error becomes io_error, without passing its text on', async () => {
    const broken = { ...createMemoryRecords(), append: async () => { throw new Error('C:\Users\someone\secret path exploded') } }
    const answer = await createRecordsIpc(broken)['records:append']('log', 'x')
    expect(answer).toEqual({ ok: false, code: 'io_error', message: 'the records store failed' })
  })
})
