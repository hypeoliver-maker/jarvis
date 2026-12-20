import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createStore, isSecretKey } from './store.mjs'

const tmp = async () => path.join(await mkdtemp(path.join(os.tmpdir(), 'jarvis-store-')), 'jarvis-store.json')
// A stand-in for safeStorage: reversible, and visibly not plain text.
const crypto = { canEncrypt: () => true, encrypt: (s) => Buffer.from(`ENC(${s})`), decrypt: (b) => b.toString().slice(4, -1) }

describe('createStore', () => {
  it('starts empty, persists across instances, and removes keys', async () => {
    const file = await tmp()
    const a = createStore({ file }).load()
    expect(a.snapshot()).toEqual({})
    a.set('jarvis.settings.v1', '{"a":1}')
    a.set('jarvis.notes.v1', 'hello')
    a.flush()

    const b = createStore({ file }).load()
    expect(b.snapshot()).toEqual({ 'jarvis.settings.v1': '{"a":1}', 'jarvis.notes.v1': 'hello' })
    b.remove('jarvis.notes.v1')
    b.flush()
    expect(createStore({ file }).load().get('jarvis.notes.v1')).toBeNull()
  })

  it('debounces writes: many quick changes hit the disk once, and flush() forces it (used on quit)', async () => {
    const file = await tmp()
    const s = createStore({ file, debounceMs: 20 }).load()
    s.set('a', '1')
    s.set('a', '2')
    s.set('a', '3')
    await expect(readFile(file)).rejects.toThrow() // nothing written yet
    await new Promise((r) => setTimeout(r, 60))
    expect(JSON.parse(await readFile(file, 'utf8')).data.a).toBe('3')
    s.set('b', 'x')
    s.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).data.b).toBe('x')
  })

  it('writes atomically (no leftover temp file) and coerces values to strings like localStorage', async () => {
    const file = await tmp()
    const s = createStore({ file }).load()
    s.set('n', 42)
    s.flush()
    expect(await readdir(path.dirname(file))).toEqual(['jarvis-store.json'])
    expect(s.get('n')).toBe('42')
  })

  it('keeps internal "__" keys out of the renderer snapshot', async () => {
    const s = createStore({ file: await tmp() }).load()
    s.set('__window', '{"x":1}')
    s.set('jarvis.a', 'b')
    expect(s.snapshot()).toEqual({ 'jarvis.a': 'b' })
    expect(s.get('__window')).toBe('{"x":1}')
  })

  it('encrypts secrets (the Finnhub key) at rest but not ordinary data, and reads them back', async () => {
    const file = await tmp()
    const s = createStore({ file, ...crypto }).load()
    s.set('jarvis.finnhub.key.v1', 'SUPERSECRETKEY123')
    s.set('jarvis.notes.v1', 'plain note')
    s.flush()
    const onDisk = await readFile(file, 'utf8')
    expect(onDisk).not.toContain('SUPERSECRETKEY123')
    expect(onDisk).toContain('plain note')
    expect(JSON.parse(onDisk).data['jarvis.finnhub.key.v1']).toHaveProperty('enc')
    expect(createStore({ file, ...crypto }).load().get('jarvis.finnhub.key.v1')).toBe('SUPERSECRETKEY123')
  })

  it('falls back to plain text when the OS cannot encrypt, and drops (never crashes on) a secret it cannot decrypt', async () => {
    const file = await tmp()
    const plain = createStore({ file }).load()
    plain.set('jarvis.finnhub.key.v1', 'KEYABCDEFGHIJ')
    plain.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).data['jarvis.finnhub.key.v1']).toBe('KEYABCDEFGHIJ')

    const enc = createStore({ file, ...crypto }).load() // reads the plain value fine
    enc.set('jarvis.finnhub.key.v1', 'KEYABCDEFGHIJ')
    enc.flush()
    const broken = createStore({ file, canEncrypt: () => true, decrypt: () => { throw new Error('different user') } }).load()
    expect(broken.get('jarvis.finnhub.key.v1')).toBeNull()
  })

  it('never overwrites a corrupt file: it is set aside for recovery and the app starts clean', async () => {
    const file = await tmp()
    await writeFile(file, '{ not json')
    const s = createStore({ file }).load()
    expect(s.snapshot()).toEqual({})
    const files = await readdir(path.dirname(file))
    expect(files.some((f) => f.startsWith('jarvis-store.json.corrupt-'))).toBe(true)
    s.set('a', 'b')
    s.flush()
    expect(JSON.parse(await readFile(file, 'utf8')).data.a).toBe('b')
  })

  it('knows which keys are secret', () => {
    expect(isSecretKey('jarvis.finnhub.key.v1')).toBe(true)
    expect(isSecretKey('jarvis.settings.v1')).toBe(false)
    expect(isSecretKey('jarvis.portfolios.v2')).toBe(false)
  })
})
