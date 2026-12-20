import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import { hfModelUrl, modelFileList } from '../src/core/config/stt.js'

// The one place that downloads a speech-to-text model: fetches the fixed, well-known file list of one model (core/config/stt.js) from
// Hugging Face and writes it under <destDir>/<modelId>/. Used by both scripts/download-stt-model.mjs (a one-time manual command) and
// electron/main.mjs's "Download" IPC handler behind Settings > Voice input - so there is exactly one download implementation, one
// retry policy, one place that decides a file is really finished. Node-only (fs, no browser API); the audio pipeline never imports it.
//
// Every file is written to a ".part" path first and renamed into place only once fully received and size-checked, so a cancelled or
// crashed download never leaves a file that LOOKS complete but is not (the same file modelStatus() would otherwise call "ready").

const RETRIES = 3

async function existingSize(file) {
  try {
    return (await stat(file)).size
  } catch {
    return -1
  }
}

async function downloadOne(url, dest, { fetchImpl, onBytes }) {
  const res = await fetchImpl(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (!res.body?.getReader) throw new Error('response has no readable body')

  const totalBytes = Number(res.headers?.get?.('content-length')) || null
  const tmp = `${dest}.part`
  const out = createWriteStream(tmp)
  let received = 0

  try {
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength ?? value.length ?? 0
      if (!out.write(value)) await new Promise((r) => out.once('drain', r))
      onBytes(received, totalBytes)
    }
    out.end()
    await finished(out)
  } catch (e) {
    out.destroy()
    await rm(tmp, { force: true })
    throw e
  }

  if (totalBytes != null && received !== totalBytes) {
    await rm(tmp, { force: true })
    throw new Error(`expected ${totalBytes} bytes, got ${received}`)
  }
  await rename(tmp, dest)
}

/**
 * @param {{repo: string, dtype: string, id: string}} model  a STT_MODELS entry
 * @param {string} destDir  the folder models live in (its own models/<id>/ subfolder is created)
 * @param {{onProgress?: (p: object) => void, fetchImpl?: typeof fetch, force?: boolean}} [opts]
 *   onProgress gets {file, fileIndex, fileCount, path, bytes, totalBytes} after each file (bytes is the string 'cached' or
 *   'skipped (optional)' instead of a number for those two cases). `force` re-downloads even a file that already looks present.
 * @returns {Promise<{ dir: string, files: string[] }>}
 */
export async function downloadModel(model, destDir, { onProgress, fetchImpl = fetch, force = false } = {}) {
  const files = modelFileList(model)
  const modelDir = path.join(destDir, model.id)
  const written = []

  for (const [fileIndex, f] of files.entries()) {
    const dest = path.join(modelDir, f.path)
    await mkdir(path.dirname(dest), { recursive: true })
    const progress = (bytes, totalBytes = null) => onProgress?.({ file: f.path, fileIndex, fileCount: files.length, path: dest, bytes, totalBytes })

    if (!force && (await existingSize(dest)) > 0) {
      progress('cached')
      written.push(dest)
      continue
    }

    let lastError = null
    let ok = false
    for (let attempt = 1; attempt <= RETRIES && !ok; attempt++) {
      try {
        await downloadOne(hfModelUrl(model, f.path), dest, { fetchImpl, onBytes: progress })
        ok = true
      } catch (e) {
        lastError = e
      }
    }
    if (!ok) {
      if (f.required) throw new Error(`Could not download ${f.path}: ${lastError.message}`)
      progress('skipped (optional)')
    } else {
      written.push(dest)
    }
  }
  return { dir: modelDir, files: written }
}
