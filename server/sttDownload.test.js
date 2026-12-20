import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { modelFileList } from '../src/core/config/stt.js'
import { downloadModel } from './sttDownload.js'

const MODEL = { id: 'test-model', repo: 'onnx-community/whisper-small', dtype: 'q8' }
const FILES = modelFileList(MODEL)
const bytesFor = (path, seed = 1) => new TextEncoder().encode(`${path}:${'x'.repeat(seed * 20)}`)
// hfModelUrl always joins as ".../resolve/main/<filePath>": matching on "/<filePath>" (not a bare suffix) avoids one file's path
// being a suffix of another's (e.g. "config.json" is a suffix of "generation_config.json" too).
const forFile = (url, filePath) => url.endsWith(`/${filePath}`)

/** A real Response with a real streaming (chunked) body, the way the network actually delivers one. */
function chunkedResponse(data, { status = 200 } = {}) {
  const chunk = 7
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < data.length; i += chunk) controller.enqueue(data.subarray(i, i + chunk))
      controller.close()
    },
  })
  return new Response(stream, { status, headers: status === 200 ? { 'content-length': String(data.length) } : {} })
}

/** Serves bytesByUrl(url) for every request; null means "404". */
function fakeFetch(bytesByUrl) {
  return vi.fn(async (url) => {
    const data = bytesByUrl(url)
    return data == null ? new Response('missing', { status: 404 }) : chunkedResponse(data)
  })
}

let dir
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-stt-dl-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('downloadModel', () => {
  it('downloads every file of the model to <destDir>/<modelId>/<path>, matching the bytes exactly', async () => {
    const fetchImpl = fakeFetch((url) => {
      const f = FILES.find((x) => forFile(url, x.path))
      return f ? bytesFor(f.path) : null
    })
    const { dir: modelDir, files } = await downloadModel(MODEL, dir, { fetchImpl })
    expect(modelDir).toBe(path.join(dir, MODEL.id))
    expect(files).toHaveLength(FILES.length)
    for (const f of FILES) expect(await readFile(path.join(modelDir, f.path))).toEqual(Buffer.from(bytesFor(f.path)))
    expect(fetchImpl).toHaveBeenCalledTimes(FILES.length)
  })

  it('never leaves a ".part" file behind on success', async () => {
    const fetchImpl = fakeFetch(() => bytesFor('x'))
    await downloadModel(MODEL, dir, { fetchImpl })
    for (const f of FILES) await expect(stat(path.join(dir, MODEL.id, `${f.path}.part`))).rejects.toThrow()
  })

  it('reports progress per file, including its index, the total file count and the byte counts', async () => {
    const fetchImpl = fakeFetch((url) => bytesFor(url, 3))
    const seen = []
    await downloadModel(MODEL, dir, { fetchImpl, onProgress: (p) => seen.push(p) })
    const first = FILES[0]
    const target = seen.findLast((p) => p.file === first.path) // the last progress event for this file, i.e. once fully received
    expect(target).toMatchObject({ fileIndex: 0, fileCount: FILES.length })
    expect(target.bytes).toBe(target.totalBytes) // fully received
    expect(target.bytes).toBeGreaterThan(0)
  })

  it('skips a file that is already fully present, with no network call for it', async () => {
    const already = path.join(dir, MODEL.id, FILES[0].path)
    await mkdir(path.dirname(already), { recursive: true })
    await writeFile(already, 'already here')
    const fetchImpl = fakeFetch((url) => bytesFor(url))
    const seen = []
    await downloadModel(MODEL, dir, { fetchImpl, onProgress: (p) => seen.push(p) })
    expect(await readFile(already, 'utf8')).toBe('already here') // untouched
    expect(seen.find((p) => p.file === FILES[0].path)).toMatchObject({ bytes: 'cached' })
    expect(fetchImpl.mock.calls.some(([u]) => forFile(u, FILES[0].path))).toBe(false)
  })

  it('force re-downloads a file even though it is already present', async () => {
    const already = path.join(dir, MODEL.id, FILES[0].path)
    await mkdir(path.dirname(already), { recursive: true })
    await writeFile(already, 'stale')
    const fetchImpl = fakeFetch((url) => bytesFor(url))
    await downloadModel(MODEL, dir, { fetchImpl, force: true })
    const rewritten = await readFile(already, 'utf8')
    expect(rewritten).not.toBe('stale')
    expect(rewritten).toContain(FILES[0].path)
  })

  it('retries a failing required file up to 3 times, then fails the whole model', async () => {
    const fetchImpl = vi.fn(async () => new Response('server error', { status: 500 }))
    await expect(downloadModel(MODEL, dir, { fetchImpl })).rejects.toThrow(/Could not download/)
    const first = FILES[0].path
    expect(fetchImpl.mock.calls.filter(([u]) => forFile(u, first)).length).toBe(3)
  })

  it('recovers from one transient failure without needing all 3 attempts', async () => {
    const flaky = FILES[0].path
    let calledForFlaky = 0
    const fetchImpl = vi.fn(async (url) => {
      if (forFile(url, flaky)) {
        calledForFlaky++
        if (calledForFlaky === 1) return new Response('boom', { status: 500 })
      }
      return chunkedResponse(bytesFor(url))
    })
    const { files } = await downloadModel(MODEL, dir, { fetchImpl })
    expect(files).toHaveLength(FILES.length)
    const written = await readFile(path.join(dir, MODEL.id, flaky))
    expect(written.toString()).toContain(flaky) // came from the successful attempt, not the failed one
    expect(calledForFlaky).toBe(2) // one failure, one success - not the full retry budget
  })

  it('does not fail the whole model when only an optional file is missing', async () => {
    const optional = FILES.find((f) => !f.required)
    const fetchImpl = fakeFetch((url) => (forFile(url, optional.path) ? null : bytesFor(url)))
    const { files } = await downloadModel(MODEL, dir, { fetchImpl })
    expect(files.length).toBe(FILES.length - 1) // the optional one was skipped, not written
    await expect(stat(path.join(dir, MODEL.id, optional.path))).rejects.toThrow()
  })

  it('fails the whole model when a required file is missing', async () => {
    const required = FILES.find((f) => f.required)
    const fetchImpl = fakeFetch((url) => (forFile(url, required.path) ? null : bytesFor(url)))
    await expect(downloadModel(MODEL, dir, { fetchImpl })).rejects.toThrow(/Could not download/)
  })

  it('rejects (and cleans up) a response shorter than its declared content-length', async () => {
    const fetchImpl = vi.fn(async () => {
      const stream = new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('short')), c.close()) })
      return new Response(stream, { status: 200, headers: { 'content-length': '99999' } })
    })
    await expect(downloadModel(MODEL, dir, { fetchImpl })).rejects.toThrow(/Could not download/)
    const required = FILES.find((f) => f.required)
    await expect(stat(path.join(dir, MODEL.id, `${required.path}.part`))).rejects.toThrow()
  })
})
