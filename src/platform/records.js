// `platform.records`: the platform's append-only line store (Phase 3, decision D2). A collection is a named list of single-line strings that
// only ever grows by appending, or is replaced whole and atomically (compaction). It is deliberately dumb: it knows nothing about JSON,
// memory or conversations - the engines above it (src/memory) decide what a line means. That keeps the privileged surface in the desktop
// main process to "append, read, replace, remove a named list of lines".
//
// One contract, several backings (src/testing/recordsContract.js is the shared test suite):
//   - createMemoryRecords()          in memory (tests, Node, and the browser adapter's fallback)
//   - createStorageRecords(storage)  over a key/value storage (the browser adapter; small, and only the fallback)
//   - electron/records.mjs           real files in the app's data folder (desktop; the main process is the only writer)
//
// A line is committed once its newline is stored. A cut-off last line (a crash mid-append) is never returned, and the next append heals it.
// Encryption at rest is a seam, not a feature yet (decision D6): the file backing takes an optional per-line codec (electron/records.mjs).

export const RECORDS_LIMITS = Object.freeze({ maxLineBytes: 65_536, maxCollectionBytes: 64 * 1024 * 1024, maxBrowserCollectionBytes: 2_000_000 })

const NAME = /^[a-z][a-z0-9-]{0,47}$/
const PREFIX = /^[a-z0-9-]{0,48}$/
const encoder = new TextEncoder()

export class RecordsError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'RecordsError'
    this.code = code
  }
}

export const byteLength = (text) => encoder.encode(text).length

/** A collection name: lower-case letters, digits and hyphens, starting with a letter, at most 48 characters. */
export function checkCollection(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new RecordsError('invalid_collection', 'a collection name is 1-48 characters: lower-case letters, digits and hyphens, starting with a letter')
  return name
}

/** What list() may be asked for: the start of a collection name (it may be empty). */
export function checkPrefix(prefix = '') {
  if (typeof prefix !== 'string' || !PREFIX.test(prefix)) throw new RecordsError('invalid_collection', 'a collection prefix is at most 48 lower-case letters, digits and hyphens')
  return prefix
}

/** One line: a non-empty string with no line break, at most RECORDS_LIMITS.maxLineBytes bytes of UTF-8. */
export function checkLine(line) {
  if (typeof line !== 'string' || line === '' || /[\r\n]/.test(line)) throw new RecordsError('invalid_line', 'a line must be a non-empty string without a line break')
  if (byteLength(line) > RECORDS_LIMITS.maxLineBytes) throw new RecordsError('line_too_large', `a line may be at most ${RECORDS_LIMITS.maxLineBytes} bytes`)
  return line
}

export function checkLines(lines) {
  if (!Array.isArray(lines)) throw new RecordsError('invalid_line', 'lines must be an array of strings')
  for (const line of lines) checkLine(line)
  return lines
}

/** The bytes a list of lines takes when stored (each line plus its newline). */
export const bytesOfLines = (lines) => lines.reduce((sum, line) => sum + byteLength(line) + 1, 0)

const full = (name, cap) => new RecordsError('collection_full', `the collection "${name}" would grow past ${cap} bytes`)

/** An in-memory store. `maxCollectionBytes` is the cap per collection. */
export function createMemoryRecords({ maxCollectionBytes = RECORDS_LIMITS.maxCollectionBytes } = {}) {
  const collections = new Map()
  return {
    kind: 'memory',
    async append(name, line) {
      checkCollection(name)
      checkLine(line)
      const lines = collections.get(name) ?? []
      if (bytesOfLines(lines) + byteLength(line) + 1 > maxCollectionBytes) throw full(name, maxCollectionBytes)
      collections.set(name, [...lines, line])
    },
    async readAll(name) {
      checkCollection(name)
      return [...(collections.get(name) ?? [])]
    },
    async rewrite(name, lines) {
      checkCollection(name)
      checkLines(lines)
      if (bytesOfLines(lines) > maxCollectionBytes) throw full(name, maxCollectionBytes)
      collections.set(name, [...lines])
    },
    async remove(name) {
      checkCollection(name)
      collections.delete(name)
    },
    async size(name) {
      checkCollection(name)
      const lines = collections.get(name) ?? []
      return { lines: lines.length, bytes: bytesOfLines(lines), torn: false }
    },
    async list(prefix = '') {
      checkPrefix(prefix)
      return [...collections.keys()].filter((name) => name.startsWith(prefix)).sort()
    },
  }
}

/**
 * A store over a key/value storage (`getItem`, `setItem`, `removeItem`, `keys`): the browser build's backing. Each collection is one value
 * holding its lines, each followed by a newline, so every append rewrites that value - fine for the small fallback it is for, and the reason
 * its default cap is far below the desktop's.
 */
export function createStorageRecords(storage, { prefix = 'jarvis.rec.', maxCollectionBytes = RECORDS_LIMITS.maxBrowserCollectionBytes } = {}) {
  const keyOf = (name) => `${prefix}${name}`
  const wrap = (fn) => {
    try {
      return fn()
    } catch (e) {
      if (e instanceof RecordsError) throw e
      throw new RecordsError('io_error', `the storage refused the change: ${String(e?.message ?? e).slice(0, 120)}`)
    }
  }
  // Only lines that end in a newline count; whatever follows the last newline is a cut-off write and is ignored.
  const read = (name) => {
    const raw = storage.getItem(keyOf(name)) ?? ''
    return { lines: raw.split('\n').slice(0, -1).filter((line) => line !== ''), torn: raw !== '' && !raw.endsWith('\n') }
  }
  const text = (lines) => lines.map((line) => `${line}\n`).join('')

  return {
    kind: 'browser-storage',
    async append(name, line) {
      checkCollection(name)
      checkLine(line)
      const { lines } = read(name)
      if (bytesOfLines(lines) + byteLength(line) + 1 > maxCollectionBytes) throw full(name, maxCollectionBytes)
      wrap(() => storage.setItem(keyOf(name), text([...lines, line])))
    },
    async readAll(name) {
      checkCollection(name)
      return read(name).lines
    },
    async rewrite(name, lines) {
      checkCollection(name)
      checkLines(lines)
      if (bytesOfLines(lines) > maxCollectionBytes) throw full(name, maxCollectionBytes)
      wrap(() => storage.setItem(keyOf(name), text(lines)))
    },
    async remove(name) {
      checkCollection(name)
      wrap(() => storage.removeItem(keyOf(name)))
    },
    async size(name) {
      checkCollection(name)
      const { lines, torn } = read(name)
      return { lines: lines.length, bytes: bytesOfLines(lines), torn }
    },
    async list(listPrefix = '') {
      checkPrefix(listPrefix)
      return storage
        .keys()
        .filter((key) => key.startsWith(prefix))
        .map((key) => key.slice(prefix.length))
        .filter((name) => NAME.test(name) && name.startsWith(listPrefix))
        .sort()
    },
  }
}
