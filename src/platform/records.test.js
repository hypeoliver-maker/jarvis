import { describe, expect, it } from 'vitest'
import { recordsContract } from '../testing/recordsContract.js'
import { browser } from './browser.js'
import { createElectronAdapter } from './electron.js'
import { createMemoryRecords, createStorageRecords, RecordsError } from './records.js'

recordsContract('in-memory adapter', (options) => createMemoryRecords(options))

function fakeStorage(seed = {}) {
  const map = new Map(Object.entries(seed))
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    keys: () => [...map.keys()],
  }
}

recordsContract('browser-storage adapter', (options) => createStorageRecords(fakeStorage(), options))

describe('in-memory adapter', () => {
  it('two stores never share data', async () => {
    const a = createMemoryRecords()
    const b = createMemoryRecords()
    await a.append('log', 'only in a')
    expect(await b.readAll('log')).toEqual([])
  })

  it('hands out copies: changing what readAll returned changes nothing stored', async () => {
    const store = createMemoryRecords()
    await store.append('log', 'one')
    const lines = await store.readAll('log')
    lines.push('smuggled')
    lines[0] = 'changed'
    expect(await store.readAll('log')).toEqual(['one'])
  })
})

describe('browser-storage adapter', () => {
  it('keeps each collection in its own jarvis.rec.<name> value, one line per newline, and lists nothing else', async () => {
    const storage = fakeStorage({ 'jarvis.notes.v1': 'my notes', 'jarvis.rec.Not A Name': 'x\n', 'jarvis.settings.v1': '{}' })
    const store = createStorageRecords(storage)
    await store.append('log', 'hello')
    await store.append('log', 'world')
    expect(storage.map.get('jarvis.rec.log')).toBe('hello\nworld\n')
    expect(await store.list()).toEqual(['log'])
  })

  it('a storage that refuses the write (quota, private mode) fails with io_error and leaves the collection as it was', async () => {
    const storage = fakeStorage()
    const store = createStorageRecords(storage)
    await store.append('log', 'kept')
    storage.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    const error = await store.append('log', 'lost').then(() => null, (e) => e)
    expect(error).toBeInstanceOf(RecordsError)
    expect(error.code).toBe('io_error')
    expect(await store.readAll('log')).toEqual(['kept'])
    expect(await store.rewrite('log', ['x']).then(() => null, (e) => e.code)).toBe('io_error')
    expect(await store.readAll('log')).toEqual(['kept'])
  })

  it('a value cut off mid-line is read up to its last complete line, reported as torn, and healed by the next append', async () => {
    const storage = fakeStorage({ 'jarvis.rec.log': 'a\nb\nhalf a li' })
    const store = createStorageRecords(storage)
    expect(await store.readAll('log')).toEqual(['a', 'b'])
    expect(await store.size('log')).toEqual({ lines: 2, bytes: 4, torn: true })
    await store.append('log', 'c')
    expect(await store.readAll('log')).toEqual(['a', 'b', 'c'])
    expect(await store.size('log')).toEqual({ lines: 3, bytes: 6, torn: false })
  })
})

describe('platform adapters: records', () => {
  it('the browser adapter keeps records in the browser storage under jarvis.rec.<name>', async () => {
    await browser.records.append('adapter-test', 'x')
    expect(browser.storage.getItem('jarvis.rec.adapter-test')).toBe('x\n')
    await browser.records.remove('adapter-test')
    expect(browser.storage.getItem('jarvis.rec.adapter-test')).toBeNull()
    expect(browser.records.kind).toBe('browser-storage')
  })

  it('the browser and desktop adapters expose the same members, so the code above them never asks which one it has', () => {
    const desktop = createElectronAdapter({ storage: { snapshot: {} } })
    expect(Object.keys(browser.records).sort()).toEqual(Object.keys(desktop.records).sort())
    expect(Object.keys(desktop.records).sort()).toEqual(['append', 'kind', 'list', 'readAll', 'remove', 'rewrite', 'size'])
  })
})
