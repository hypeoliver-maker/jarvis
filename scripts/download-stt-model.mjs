#!/usr/bin/env node
// One-time local download of a speech-to-text model (see src/core/config/stt.js for the catalog) into <project>/models/stt/<id>/,
// the same folder the dev server (server/sttModelPlugin.js) and `npm run desktop:dev` (electron/main.mjs, DEV_URL mode) serve
// same-origin, so the running app finds it without any extra setup. A packaged desktop build downloads through its own
// Settings > Voice input instead (into its user data folder), using this exact same downloader (server/sttDownload.js).
//
//   node scripts/download-stt-model.mjs                       # the default model (whisper-small-q8)
//   node scripts/download-stt-model.mjs --model=whisper-base-q8
//   node scripts/download-stt-model.mjs --force                # re-download even if files already look complete
//
// Only ever talks to huggingface.co, over https, fetching exactly the files core/config/stt.js names for the chosen model.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_STT_MODEL_ID, sttModelById } from '../src/core/config/stt.js'
import { downloadModel } from '../server/sttDownload.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]))

const model = sttModelById(args.model ?? DEFAULT_STT_MODEL_ID)
const destDir = args.out ? path.resolve(args.out) : path.join(ROOT, 'models', 'stt')

console.log(`Downloading ${model.label} (${model.repo}, ~${model.sizeMB} MB) into ${path.join(destDir, model.id)}`)

const isTTY = !!process.stdout.isTTY
let lastFile = null
let lastPrintedMB = -1
try {
  const { dir, files } = await downloadModel(model, destDir, {
    force: !!args.force,
    onProgress: (p) => {
      const line = `  [${p.fileIndex + 1}/${p.fileCount}] ${p.file}`
      if (p.file !== lastFile) {
        if (lastFile) process.stdout.write('\n')
        lastFile = p.file
        lastPrintedMB = -1
        process.stdout.write(typeof p.bytes === 'string' ? `${line}  ${p.bytes}` : line)
        return
      }
      if (typeof p.bytes === 'string') return
      const mb = Math.floor(p.bytes / 1e6) // a real terminal redraws the line live (\r); anything else (a log, this session's output) only
      if (mb === lastPrintedMB) return // gets one line per whole MB, not one per network chunk
      lastPrintedMB = mb
      const text = `${line}  ${(p.bytes / 1e6).toFixed(1)}${p.totalBytes ? `/${(p.totalBytes / 1e6).toFixed(1)}` : ''} MB`
      process.stdout.write(isTTY ? `\r${text}` : `\n${text}`)
    },
  })
  console.log(`\nDone: ${files.length} files in ${dir}`)
} catch (e) {
  console.error(`\nDownload failed: ${e.message}`)
  process.exit(1)
}
