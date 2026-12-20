import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { modelFileList, STT_MODELS } from '../src/core/config/stt.js'
import { handleSttModelRequest, listSttModels, modelStatus, resolveSttFile } from './sttModelRoute.js'

const MODEL = STT_MODELS[0] // whisper-small-q8, required files include onnx/encoder_model_q8.onnx etc.
const REQUIRED = modelFileList(MODEL).filter((f) => f.required)

let dir

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-stt-'))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function writeModelFiles(files) {
  for (const rel of files) {
    const full = path.join(dir, MODEL.id, rel)
    await mkdir(path.dirname(full), { recursive: true })
    await writeFile(full, 'x'.repeat(16)) // non-empty: a 0-byte file must not count as present
  }
}

describe('modelStatus / listSttModels', () => {
  it('is not ready when nothing has been downloaded', async () => {
    const status = await modelStatus(dir, MODEL)
    expect(status.ready).toBe(false)
    expect(status.missing.length).toBe(REQUIRED.length)
  })

  it('is not ready until every required file is present (optional ones do not count)', async () => {
    const allButOne = REQUIRED.slice(0, -1).map((f) => f.path)
    await writeModelFiles(allButOne)
    let status = await modelStatus(dir, MODEL)
    expect(status.ready).toBe(false)
    expect(status.missing).toEqual([REQUIRED.at(-1).path])

    await writeModelFiles([REQUIRED.at(-1).path])
    status = await modelStatus(dir, MODEL)
    expect(status.ready).toBe(true)
    expect(status.missing).toEqual([])
  })

  it('treats a 0-byte file as missing (an interrupted download, not a real file)', async () => {
    for (const f of REQUIRED) await mkdir(path.join(dir, MODEL.id, path.dirname(f.path)), { recursive: true })
    for (const f of REQUIRED) await writeFile(path.join(dir, MODEL.id, f.path), '') // empty
    expect((await modelStatus(dir, MODEL)).ready).toBe(false)
  })

  it('lists every model in the catalog with its own ready state', async () => {
    await writeModelFiles(REQUIRED.map((f) => f.path))
    const list = await listSttModels(dir)
    expect(list.map((m) => m.id)).toEqual(STT_MODELS.map((m) => m.id))
    expect(list.find((m) => m.id === MODEL.id).ready).toBe(true)
    expect(list.filter((m) => m.id !== MODEL.id).every((m) => m.ready === false)).toBe(true)
  })
})

describe('resolveSttFile: only a file the model actually declares, inside its own folder', () => {
  beforeEach(() => writeModelFiles(REQUIRED.map((f) => f.path)))

  it('resolves a real, known file to its absolute path', async () => {
    const abs = await resolveSttFile(dir, MODEL.id, REQUIRED[0].path)
    expect(abs).toBe(path.join(dir, MODEL.id, REQUIRED[0].path))
  })

  it('refuses an unknown model id', async () => {
    expect(await resolveSttFile(dir, 'not-a-real-model', REQUIRED[0].path)).toBeNull()
  })

  it('refuses a path the model does not list, even if such a file exists on disk', async () => {
    await writeFile(path.join(dir, MODEL.id, 'secret.txt'), 'nope')
    expect(await resolveSttFile(dir, MODEL.id, 'secret.txt')).toBeNull()
  })

  it('refuses path traversal, however it is spelled', async () => {
    for (const evil of ['../secret.txt', '..%2Fsecret.txt', 'onnx/../../secret.txt', '../../../../etc/passwd']) {
      expect(await resolveSttFile(dir, MODEL.id, evil)).toBeNull()
    }
  })

  it('refuses a known file name that has not actually been downloaded yet', async () => {
    expect(await resolveSttFile(dir, 'whisper-base-q8', 'tokenizer.json')).toBeNull()
  })
})

describe('handleSttModelRequest: the two routes', () => {
  it('lists models at the route root', async () => {
    const res = await handleSttModelRequest({ method: 'GET', url: '' }, dir)
    expect(res).toMatchObject({ status: 200, kind: 'json' })
    expect(res.body.models.map((m) => m.id)).toEqual(STT_MODELS.map((m) => m.id))
  })

  it('serves a real file with the right content type', async () => {
    await writeModelFiles([REQUIRED[0].path])
    const res = await handleSttModelRequest({ method: 'GET', url: `/${MODEL.id}/${REQUIRED[0].path}` }, dir)
    expect(res).toMatchObject({ status: 200, kind: 'file', path: path.join(dir, MODEL.id, REQUIRED[0].path) })
    expect(res.contentType).toMatch(/onnx|json/)
  })

  it('404s a file that is not there, and never leaks a filesystem error', async () => {
    const res = await handleSttModelRequest({ method: 'GET', url: `/${MODEL.id}/onnx/encoder_model_q8.onnx` }, dir)
    expect(res).toMatchObject({ status: 404, kind: 'json' })
    expect(res.body.error).not.toMatch(/ENOENT|C:\\|\/home\//)
  })

  it('rejects anything but GET', async () => {
    expect((await handleSttModelRequest({ method: 'POST', url: '' }, dir)).status).toBe(405)
  })

  it('rejects path traversal reaching it as a raw request URL', async () => {
    const res = await handleSttModelRequest({ method: 'GET', url: `/${MODEL.id}/../../secret.txt` }, dir)
    expect(res.status).toBe(404)
  })
})
