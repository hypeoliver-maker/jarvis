import { describe, expect, it, vi } from 'vitest'
import { createElectronAdapter } from './electron.js'

// A stand-in for window.jarvisNative (what electron/preload.cjs exposes).
function fakeNative(over = {}) {
  const persisted = new Map()
  const native = {
    info: { name: 'JARVIS', version: '1.2.3', os: 'win32', titleBarHeight: 36, dataFolder: 'C:/x/data', packaged: true },
    storage: { snapshot: { 'jarvis.a': '1' }, set: vi.fn((k, v) => persisted.set(k, v)), remove: vi.fn((k) => persisted.delete(k)) },
    http: { nextId: vi.fn(() => 'r1'), request: vi.fn(async () => ({ status: 200, statusText: 'OK', headers: [['content-type', 'application/json']], body: new TextEncoder().encode('{"ok":true}') })), abort: vi.fn() },
    files: { open: vi.fn(async () => []), save: vi.fn(async () => ({ saved: true })) },
    openExternal: vi.fn(),
    openDataFolder: vi.fn(),
    ...over,
  }
  return { native, persisted }
}

describe('electron adapter: storage', () => {
  it('hydrates from the persisted snapshot and writes every change through', () => {
    const { native, persisted } = fakeNative()
    const { storage } = createElectronAdapter(native)
    expect(storage.getItem('jarvis.a')).toBe('1')
    expect(storage.getItem('nope')).toBeNull()
    storage.setItem('jarvis.b', 42)
    expect(storage.getItem('jarvis.b')).toBe('42') // strings, like localStorage
    expect(persisted.get('jarvis.b')).toBe('42')
    expect(storage.keys().sort()).toEqual(['jarvis.a', 'jarvis.b'])
    storage.removeItem('jarvis.a')
    expect(storage.getItem('jarvis.a')).toBeNull()
    expect(native.storage.remove).toHaveBeenCalledWith('jarvis.a')
  })
})

describe('electron adapter: http', () => {
  it('builds real upstream URLs (no dev-server proxy) and answers through a genuine Response', async () => {
    const { native } = fakeNative()
    const { http } = createElectronAdapter(native)
    expect(http.mode).toBe('direct')
    expect(http.url('yahoo', '/v8/finance/chart/AAPL')).toBe('https://query1.finance.yahoo.com/v8/finance/chart/AAPL')
    expect(http.newsUrl('bbc')).toMatch(/^https:\/\/feeds\.bbci\.co\.uk\//)

    const res = await http.fetch(http.url('yahoo', '/x'), { headers: { Accept: 'application/json' } })
    expect(res.ok).toBe(true)
    expect(res.headers.get('content-type')).toBe('application/json')
    expect(await res.json()).toEqual({ ok: true })
    expect(native.http.request).toHaveBeenCalledWith({ id: 'r1', url: 'https://query1.finance.yahoo.com/x', method: 'GET', headers: { Accept: 'application/json' } })
  })

  it('passes error statuses through (the services decide what a 429 means) and handles empty-body statuses', async () => {
    const { native } = fakeNative({ http: { nextId: () => 'r', abort: vi.fn(), request: vi.fn().mockResolvedValueOnce({ status: 429, statusText: 'Too Many', headers: [], body: new Uint8Array() }).mockResolvedValueOnce({ status: 204, statusText: 'No Content', headers: [], body: new Uint8Array() }) } })
    const { http } = createElectronAdapter(native)
    expect((await http.fetch('https://x')).status).toBe(429)
    expect((await http.fetch('https://x')).status).toBe(204)
  })

  it('a refused or failed request rejects like a network error; a caller abort rejects with AbortError and cancels the request in the main process', async () => {
    const { native } = fakeNative()
    native.http.request.mockResolvedValueOnce({ error: 'That address is not one of the services JARVIS uses.' })
    const { http } = createElectronAdapter(native)
    await expect(http.fetch('https://evil.example')).rejects.toThrow(/not one of the services/)

    const ctrl = new AbortController()
    let finish
    native.http.request.mockImplementationOnce(() => new Promise((r) => (finish = r)))
    const p = http.fetch('https://x', { signal: ctrl.signal })
    ctrl.abort()
    expect(native.http.abort).toHaveBeenCalledWith('r1')
    finish({ error: 'aborted' })
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })

    const already = new AbortController()
    already.abort()
    await expect(http.fetch('https://x', { signal: already.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('a timeout in the main process is a plain error, not an abort (so the retry logic treats it as transient)', async () => {
    const { native } = fakeNative()
    native.http.request.mockResolvedValueOnce({ error: 'timed out after 20s' })
    const err = await createElectronAdapter(native).http.fetch('https://x').catch((e) => e)
    expect(err.name).not.toBe('AbortError')
    expect(err.message).toMatch(/timed out/)
  })
})

describe('electron adapter: files, window, links', () => {
  it('turns the native open dialog result into File-like objects the import wizard can read', async () => {
    const bytes = new TextEncoder().encode('Name;Quantity\nApple;1')
    const { native } = fakeNative({ files: { open: vi.fn(async () => [{ name: 'a.csv', size: bytes.byteLength, data: bytes }]), save: vi.fn(async () => ({ saved: true })) } })
    const { files } = createElectronAdapter(native)
    const [f] = await files.pickFiles({ multiple: true })
    expect(f).toMatchObject({ name: 'a.csv', size: bytes.byteLength })
    expect(new TextDecoder().decode(await files.readFile(f))).toBe('Name;Quantity\nApple;1')
    expect(await files.pickFiles()).toBeDefined()
  })

  it('saves through the native dialog, exposes window chrome and the app info, and opens links / the data folder natively', async () => {
    const { native } = fakeNative()
    const p = createElectronAdapter(native)
    await p.files.saveFile('backup.json', '{}')
    expect(native.files.save).toHaveBeenCalledWith('backup.json', '{}')
    expect(p).toMatchObject({ id: 'electron', isDesktop: true, window: { os: 'win32', titleBarHeight: 36 }, app: { version: '1.2.3', packaged: true, dataFolder: 'C:/x/data' } })
    expect(p.localApi('/file?x=1')).toBe('/api/local-import/file?x=1')
    p.openExternal('https://example.com')
    p.openDataFolder()
    expect(native.openExternal).toHaveBeenCalledWith('https://example.com')
    expect(native.openDataFolder).toHaveBeenCalled()
  })
})

describe('electron adapter: streamed http', () => {
  const enc = (s) => new TextEncoder().encode(s)
  // A stand-in for preload's http.stream: delivers the given events, one per tick, and records the request and the cancel.
  const streaming = (events) => {
    const stopped = vi.fn()
    const stream = vi.fn((req, onEvent) => {
      events.forEach((e, i) => setTimeout(() => onEvent({ id: req.id, ...e }), i))
      return stopped
    })
    return { stream, stopped }
  }
  const adapter = (events) => {
    const s = streaming(events)
    const { native } = fakeNative()
    native.http.stream = s.stream
    return { http: createElectronAdapter(native).http, native, ...s }
  }

  it('resolves as soon as the status is known, and the body fills as chunks arrive', async () => {
    const { http, stream, stopped } = adapter([{ head: { status: 200, statusText: 'OK', headers: [['content-type', 'application/x-ndjson']] } }, { chunk: enc('{"a":1}\n') }, { chunk: enc('{"b":2}\n') }, { done: true }])
    const res = await http.fetch('http://127.0.0.1:11434/api/chat', { method: 'POST', body: '{"stream":true}', headers: { 'Content-Type': 'application/json' }, stream: true })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/x-ndjson')
    expect(await res.text()).toBe('{"a":1}\n{"b":2}\n')
    expect(stream).toHaveBeenCalledWith({ id: 'r1', url: 'http://127.0.0.1:11434/api/chat', method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"stream":true}' }, expect.any(Function))
    expect(stopped).toHaveBeenCalled() // the listener is released when the stream ends
  })

  it('a request the main process refuses rejects like a network error, before any body', async () => {
    const { http } = adapter([{ error: 'That address is not one of the services JARVIS uses.' }])
    await expect(http.fetch('https://example.com/', { stream: true })).rejects.toThrow(/not one of the services/)
  })

  it('an error part way through fails the body read, not the (already resolved) response', async () => {
    const { http } = adapter([{ head: { status: 200, statusText: 'OK', headers: [] } }, { chunk: enc('ab') }, { error: 'timed out after 180s' }])
    const res = await http.fetch('http://127.0.0.1:11434/api/chat', { stream: true })
    await expect(res.text()).rejects.toThrow(/timed out/)
  })

  it('a caller abort cancels the request in the main process and surfaces as an AbortError', async () => {
    const ctrl = new AbortController()
    const { http, native } = adapter([{ head: { status: 200, statusText: 'OK', headers: [] } }, { chunk: enc('ab') }, { error: 'aborted' }])
    const res = await http.fetch('http://127.0.0.1:11434/api/chat', { stream: true, signal: ctrl.signal })
    ctrl.abort()
    expect(native.http.abort).toHaveBeenCalledWith('r1')
    await expect(res.text()).rejects.toMatchObject({ name: 'AbortError' })
    await expect(http.fetch('x', { stream: true, signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' }) // already aborted: never sent
  })

  it('an ordinary call (no stream flag) still takes the whole-body path', async () => {
    const { http, native } = adapter([])
    await http.fetch('https://x')
    expect(native.http.request).toHaveBeenCalled()
  })
})

describe('electron adapter: records', () => {
  const answer = (value) => vi.fn(async () => ({ ok: true, value }))
  const bridge = (over = {}) => ({ append: answer(undefined), readAll: answer([]), rewrite: answer(undefined), remove: answer(undefined), size: answer({ lines: 0, bytes: 0, torn: false }), list: answer([]), ...over })

  it('passes each call to the main process with its arguments and returns what it answered', async () => {
    const { native } = fakeNative({ records: bridge({ readAll: answer(['a', 'b']), list: answer(['conv-a']) }) })
    const { records } = createElectronAdapter(native)
    expect(await records.readAll('log')).toEqual(['a', 'b'])
    expect(native.records.readAll).toHaveBeenCalledWith('log')
    await records.append('log', 'x')
    expect(native.records.append).toHaveBeenCalledWith('log', 'x')
    await records.rewrite('log', ['p', 'q'])
    expect(native.records.rewrite).toHaveBeenCalledWith('log', ['p', 'q'])
    expect(await records.list('conv-')).toEqual(['conv-a'])
    expect(native.records.list).toHaveBeenCalledWith('conv-')
    expect(records.kind).toBe('file')
  })

  it('checks names and lines itself first: nothing invalid ever crosses the bridge', async () => {
    const { native } = fakeNative({ records: bridge() })
    const { records } = createElectronAdapter(native)
    const fails = (promise) => promise.then(() => null, (e) => [e.name, e.code])
    expect(await fails(records.append('Bad Name', 'x'))).toEqual(['RecordsError', 'invalid_collection'])
    expect(await fails(records.append('log', 'a\nb'))).toEqual(['RecordsError', 'invalid_line'])
    expect(await fails(records.rewrite('log', ['fine', '']))).toEqual(['RecordsError', 'invalid_line'])
    expect(await fails(records.list('Bad Prefix'))).toEqual(['RecordsError', 'invalid_collection'])
    for (const method of Object.values(native.records)) expect(method).not.toHaveBeenCalled()
  })

  it('a refusal from the main process becomes a RecordsError with the same code and message', async () => {
    const refuse = vi.fn(async () => ({ ok: false, code: 'collection_full', message: 'too big' }))
    const { records } = createElectronAdapter(fakeNative({ records: bridge({ append: refuse }) }).native)
    const error = await records.append('log', 'x').then(() => null, (e) => e)
    expect(error).toMatchObject({ name: 'RecordsError', code: 'collection_full', message: 'too big' })
  })

  it('a bridge that fails or answers nonsense is an io_error, not a crash', async () => {
    const { records } = createElectronAdapter(fakeNative({ records: bridge({ readAll: vi.fn(async () => { throw new Error('Object has been destroyed') }), size: vi.fn(async () => undefined) }) }).native)
    expect(await records.readAll('log').then(() => null, (e) => e.code)).toBe('io_error')
    expect(await records.size('log').then(() => null, (e) => e.code)).toBe('io_error')
  })

  it('an older preload without the records bridge answers "unavailable" instead of crashing', async () => {
    const { records } = createElectronAdapter(fakeNative().native)
    expect(await records.append('log', 'x').then(() => null, (e) => [e.name, e.code])).toEqual(['RecordsError', 'unavailable'])
    expect(await records.readAll('log').then(() => null, (e) => e.code)).toBe('unavailable')
  })
})
