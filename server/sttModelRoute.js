import { stat } from 'node:fs/promises'
import path from 'node:path'
import { modelFileList, STT_MODELS } from '../src/core/config/stt.js'

// The local speech-to-text model files, served from disk, same-origin - shared by the Vite dev server (sttModelPlugin.js) and the
// desktop app (electron/main.mjs serves it under its own protocol). Models are downloaded once (scripts/download-stt-model.mjs, or
// Settings > Voice input on desktop) into a models/stt/<modelId>/ folder; this module only reads what is already there. Audio never
// passes through here - this is purely "hand the browser the model weights it asked for, from the local disk, nothing else".
//
//   GET /api/stt-models              -> which models are installed and ready, from the fixed catalog (core/config/stt.js)
//   GET /api/stt-models/<id>/<path>  -> one file of an installed model (only a path the model's own file list names)

const MIME = { '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.onnx': 'application/octet-stream' }
const contentTypeFor = (file) => MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'

/** Is every required file of `model` present (and non-empty) under `modelsDir`? */
export async function modelStatus(modelsDir, model) {
  const files = modelFileList(model)
  const checked = await Promise.all(
    files.map(async (f) => {
      try {
        const s = await stat(path.join(modelsDir, model.id, f.path))
        return { ...f, present: s.isFile() && s.size > 0, bytes: s.size }
      } catch {
        return { ...f, present: false, bytes: 0 }
      }
    }),
  )
  const missing = checked.filter((f) => f.required && !f.present).map((f) => f.path)
  return { ready: missing.length === 0, files: checked, missing }
}

/** The installed/ready status of every model in the catalog (what Settings and the engine both check before offering voice input). */
export async function listSttModels(modelsDir, models = STT_MODELS) {
  return Promise.all(
    models.map(async (m) => {
      const status = await modelStatus(modelsDir, m)
      return { id: m.id, label: m.label, sizeMB: m.sizeMB, ready: status.ready, missing: status.missing }
    }),
  )
}

/**
 * Resolves a requested "<modelId>/<filePath>" to an absolute path on disk, but ONLY for a file the model's own file list actually
 * names (core/config/stt.js modelFileList) - never an arbitrary path, so nothing outside a model's declared files is ever served,
 * whatever ends up in the folder.
 */
export async function resolveSttFile(modelsDir, modelId, filePath) {
  const model = STT_MODELS.find((m) => m.id === modelId)
  if (!model) return null
  const known = modelFileList(model).some((f) => f.path === filePath)
  if (!known) return null
  const abs = path.normalize(path.join(modelsDir, modelId, filePath))
  const base = path.normalize(path.join(modelsDir, modelId)) + path.sep
  if (!abs.startsWith(base)) return null
  try {
    const s = await stat(abs)
    return s.isFile() && s.size > 0 ? abs : null
  } catch {
    return null
  }
}

/**
 * @param {{method: string, url: string}} req  `url` relative to the mount point, e.g. "" (list) or "/whisper-small-q8/onnx/x.onnx"
 * @param {string} modelsDir  the local folder models are downloaded into
 * @returns {Promise<{status: number, kind: 'json', body: object} | {status: number, kind: 'file', path: string, contentType: string}>}
 */
export async function handleSttModelRequest(req, modelsDir) {
  if ((req.method ?? 'GET') !== 'GET') return { status: 405, kind: 'json', body: { ok: false, error: 'GET only.' } }
  const route = String(req.url ?? '').replace(/^\/+/, '').replace(/\?.*$/, '')
  if (!route) return { status: 200, kind: 'json', body: { models: await listSttModels(modelsDir) } }

  const at = route.indexOf('/')
  if (at < 0) return { status: 404, kind: 'json', body: { ok: false, error: 'Unknown route.' } }
  const modelId = decodeURIComponent(route.slice(0, at))
  const filePath = decodeURIComponent(route.slice(at + 1))
  const abs = await resolveSttFile(modelsDir, modelId, filePath)
  if (!abs) return { status: 404, kind: 'json', body: { ok: false, error: 'Model file not found. Has the model been downloaded?' } }
  return { status: 200, kind: 'file', path: abs, contentType: contentTypeFor(abs) }
}
