import { micSupported, SttError } from './recorder.js'

// Wraps the Whisper Web Worker (whisper.worker.js) behind a small, swappable interface: { isSupported, load, transcribe, dispose }.
// Today this is the only engine JARVIS ships; a future one (a different local model, or a native Tauri sidecar) only has to
// implement the same shape - nothing outside this file knows a Worker or transformers.js is involved.
//
// Model loading is the expensive part (~40s cold on this machine, profiled - WASM backend init + reading the ONNX graphs into
// memory), so this module is the single place that decides "is it already loaded" - not the caller. That makes it safe for
// several callers (a startup preload, and the mic button itself) to all call `load()` for the same model without ever paying
// for it twice: the first caller's in-flight request is shared, and once it resolves every later call for that model is a no-op.

let worker = null
let seq = 0
const pending = new Map() // request id -> { resolve, reject, onProgress }
let loadedModelId = null // the model currently warm in the worker (mirrors whisper.worker.js's own `loaded`)
let loadingPromise = null // in-flight load, so a preload and a real recording never both trigger pipeline()
let loadingModelId = null

function ensureWorker() {
  if (worker) return worker
  worker = new Worker(new URL('./whisper.worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = (e) => {
    const { id, type } = e.data
    const p = pending.get(id)
    if (!p) return
    if (type === 'progress') return void p.onProgress?.(e.data.progress)
    if (type === 'ready') {
      pending.delete(id)
      return void p.resolve()
    }
    if (type === 'result') {
      pending.delete(id)
      return void p.resolve(e.data.text)
    }
    if (type === 'error') {
      pending.delete(id)
      return void p.reject(new Error(e.data.message))
    }
  }
  worker.onerror = (e) => {
    // A worker-level failure (e.g. the module itself failed to load) has no request id: fail everything still waiting.
    for (const [id, p] of pending) {
      p.reject(new Error(e.message || 'Speech worker failed to start.'))
      pending.delete(id)
    }
  }
  return worker
}

function call(type, payload, onProgress, transfer) {
  const w = ensureWorker()
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    w.postMessage({ id, type, ...payload }, transfer ?? [])
  })
}

export const whisperEngine = {
  id: 'whisper-local',
  label: 'Whisper (on-device)',

  isSupported: () => typeof Worker !== 'undefined' && micSupported(),

  /** True once `modelId` is loaded and warm in the worker - a synchronous check, e.g. for a future "voice ready" indicator. */
  isWarm: (modelId) => loadedModelId === modelId,

  /** Loads a model (or confirms it is already loaded/loading) - safe to call from more than one place at once (a startup
   * preload and the mic button both call this; only the first actually pays the ~40s cold cost). Throws SttError('model-load-failed'). */
  async load(modelId, onProgress) {
    if (loadedModelId === modelId) return
    if (loadingModelId === modelId) return loadingPromise
    loadingModelId = modelId
    loadingPromise = call('load', { modelId }, onProgress)
      .then(() => {
        loadedModelId = modelId
      })
      .catch((e) => {
        throw new SttError('model-load-failed', e.message)
      })
      .finally(() => {
        loadingModelId = null
        loadingPromise = null
      })
    return loadingPromise
  },

  /** Transcribes one recording (see recorder.js). Throws SttError('transcribe-failed', ...) on failure. */
  async transcribe(audio, { modelId, language }) {
    try {
      return await call('transcribe', { modelId, language, audio }, null, [audio.buffer])
    } catch (e) {
      throw new SttError('transcribe-failed', e.message)
    }
  },

  dispose() {
    worker?.postMessage({ type: 'dispose' })
    worker?.terminate()
    worker = null
    pending.clear()
    loadedModelId = null
    loadingPromise = null
    loadingModelId = null
  },
}
