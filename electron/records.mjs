import fs from 'node:fs/promises'
import path from 'node:path'
import { byteLength, checkCollection, checkLine, checkLines, checkPrefix, RECORDS_LIMITS, RecordsError } from '../src/platform/records.js'

// The desktop backing of `platform.records` (src/platform/records.js): one plain JSONL file per collection in the app's data folder.
// Runs in the Electron main process only, which is the single writer: the renderer reaches it through the records:* IPC group (main.mjs,
// preload.cjs) and can name nothing but a validated collection, never a path. The rules it keeps are the ones the shared contract test
// (src/testing/recordsContract.js) states, plus the ones only real files have:
//   - a line is committed once its newline is on disk (fsync); a cut-off last line is never returned and the next append cuts it away,
//   - a rewrite goes through a temporary file and an atomic rename, so a crash leaves the previous file intact,
//   - every failure of the disk is a RecordsError('io_error'): callers never see a raw fs error.
// `codec` is the encryption seam (decision D6): it maps each line to its stored form and back. It is the identity in v1 (plain text on
// disk, like jarvis-store.json); a later step can pass a safeStorage-backed codec without changing anything above this file.

const IDENTITY = Object.freeze({ encode: (line) => line, decode: (text) => text })
const TEMP = '.tmp'
const EXT = '.jsonl'

const isRecordsError = (e) => e instanceof RecordsError
const disk = (e) => (isRecordsError(e) ? e : new RecordsError('io_error', `the disk refused the request: ${String(e?.code ?? e?.message ?? e).slice(0, 80)}`))

/**
 * The records:* IPC handlers main.mjs registers, as plain functions over a store (so they can be tested without Electron). The renderer is
 * untrusted: every argument is checked here before the store sees it, and a handler ANSWERS instead of throwing - `{ ok: true, value }` or
 * `{ ok: false, code, message }` - because an exception crossing IPC reaches the page as a vague error. A failure that is not a
 * RecordsError is reported without its text (it could carry a file path).
 */
export function createRecordsIpc(store) {
  const answer = (task) => async (...args) => {
    try {
      return { ok: true, value: await task(...args) }
    } catch (e) {
      if (isRecordsError(e)) return { ok: false, code: e.code, message: e.message }
      return { ok: false, code: 'io_error', message: 'the records store failed' }
    }
  }
  return {
    'records:append': answer((name, line) => store.append(checkCollection(name), checkLine(line))),
    'records:read': answer((name) => store.readAll(checkCollection(name))),
    'records:rewrite': answer((name, lines) => store.rewrite(checkCollection(name), checkLines(lines))),
    'records:remove': answer((name) => store.remove(checkCollection(name))),
    'records:size': answer((name) => store.size(checkCollection(name))),
    'records:list': answer((prefix) => store.list(checkPrefix(prefix))),
  }
}

/**
 * @param {{ dir: string, codec?: { encode: (line: string) => string, decode: (text: string) => string }, maxCollectionBytes?: number }} options
 */
export function createRecordsStore({ dir, codec = IDENTITY, maxCollectionBytes = RECORDS_LIMITS.maxCollectionBytes } = {}) {
  if (typeof dir !== 'string' || !dir) throw new TypeError('createRecordsStore needs the folder to keep the collections in')
  const fileOf = (name) => path.join(dir, `${name}${EXT}`)
  const tails = new Map() // collection -> the last queued operation: every operation on one collection waits for the one before it

  const queued = (name, task) => {
    const next = (tails.get(name) ?? Promise.resolve()).then(task, task)
    tails.set(name, next.catch(() => {}))
    return next.catch((e) => {
      throw disk(e)
    })
  }

  /** The stored form of a line, checked as what really lands on disk (a codec may add a break or grow the line). */
  const encoded = (line) => {
    let wire
    try {
      wire = codec.encode(line)
    } catch (e) {
      throw new RecordsError('io_error', `the codec could not encode a line: ${String(e?.message ?? e).slice(0, 80)}`)
    }
    return checkLine(wire)
  }

  /** The complete lines of a file (encoded form), and whether a cut-off line follows them. */
  async function readRaw(name) {
    let raw
    try {
      raw = await fs.readFile(fileOf(name), 'utf8')
    } catch (e) {
      if (e?.code === 'ENOENT') return { lines: [], torn: false }
      throw e
    }
    return { lines: raw.split('\n').slice(0, -1).filter((line) => line !== ''), torn: raw !== '' && !raw.endsWith('\n') }
  }

  /** Cuts away a last line that has no newline (a crash mid-append): it was never committed. */
  async function healTail(name) {
    let handle
    try {
      handle = await fs.open(fileOf(name), 'r+')
    } catch (e) {
      if (e?.code === 'ENOENT') return
      throw e
    }
    try {
      const { size } = await handle.stat()
      if (size === 0) return
      const span = Math.min(size, RECORDS_LIMITS.maxLineBytes + 2)
      const tail = Buffer.alloc(span)
      await handle.read(tail, 0, span, size - span)
      if (tail[span - 1] === 0x0a) return
      const cut = tail.lastIndexOf(0x0a)
      if (cut === -1 && span < size) throw new RecordsError('io_error', 'the end of the file is damaged beyond repair')
      await handle.truncate(cut === -1 ? 0 : size - span + cut + 1)
    } finally {
      await handle.close()
    }
  }

  const sizeOnDisk = async (name) => {
    try {
      return (await fs.stat(fileOf(name))).size
    } catch (e) {
      if (e?.code === 'ENOENT') return 0
      throw e
    }
  }

  return {
    kind: 'file',

    async append(name, line) {
      checkCollection(name)
      const wire = encoded(checkLine(line))
      return queued(name, async () => {
        await fs.mkdir(dir, { recursive: true })
        await healTail(name)
        if ((await sizeOnDisk(name)) + byteLength(wire) + 1 > maxCollectionBytes) throw new RecordsError('collection_full', `the collection "${name}" would grow past ${maxCollectionBytes} bytes`)
        const handle = await fs.open(fileOf(name), 'a')
        try {
          await handle.write(`${wire}\n`)
          await handle.sync()
        } finally {
          await handle.close()
        }
      })
    },

    async readAll(name) {
      checkCollection(name)
      return queued(name, async () => {
        const { lines } = await readRaw(name)
        return lines.map((text, i) => {
          try {
            return codec.decode(text)
          } catch {
            throw new RecordsError('undecodable_line', `line ${i + 1} of "${name}" could not be decoded`)
          }
        })
      })
    },

    async rewrite(name, lines) {
      checkCollection(name)
      checkLines(lines)
      const wires = lines.map(encoded)
      const bytes = wires.reduce((sum, wire) => sum + byteLength(wire) + 1, 0)
      if (bytes > maxCollectionBytes) throw new RecordsError('collection_full', `the collection "${name}" would grow past ${maxCollectionBytes} bytes`)
      return queued(name, async () => {
        await fs.mkdir(dir, { recursive: true })
        const temp = `${fileOf(name)}${TEMP}`
        const handle = await fs.open(temp, 'w')
        try {
          await handle.write(wires.map((wire) => `${wire}\n`).join(''))
          await handle.sync()
        } finally {
          await handle.close()
        }
        await fs.rename(temp, fileOf(name)) // atomic: a crash before this line leaves the old file whole
      })
    },

    async remove(name) {
      checkCollection(name)
      return queued(name, async () => {
        await fs.rm(fileOf(name), { force: true })
        await fs.rm(`${fileOf(name)}${TEMP}`, { force: true })
      })
    },

    async size(name) {
      checkCollection(name)
      return queued(name, async () => {
        const { lines, torn } = await readRaw(name)
        return { lines: lines.length, bytes: lines.reduce((sum, line) => sum + byteLength(line) + 1, 0), torn }
      })
    },

    async list(prefix = '') {
      checkPrefix(prefix)
      let entries
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch (e) {
        if (e?.code === 'ENOENT') return []
        throw disk(e)
      }
      return entries
        .filter((entry) => entry.isFile() && entry.name.endsWith(EXT))
        .map((entry) => entry.name.slice(0, -EXT.length))
        .filter((name) => {
          try {
            checkCollection(name)
            return name.startsWith(prefix)
          } catch {
            return false
          }
        })
        .sort()
    },
  }
}
