import { env, pipeline } from '@huggingface/transformers'
// The package only exports these two files at its root (see its package.json "exports"), not under dist/ directly.
import wasmBinaryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import wasmGlueUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import { STT_MODELS_BASE } from '../../../core/config/stt.js'

// Runs entirely off the main thread, so a several-second transcription never freezes the UI. Loads the model named in a 'load'/
// 'transcribe' message and runs it - nothing else. Every byte this worker touches is either already on this machine (the ONNX
// Runtime WASM binary, bundled into the app) or served from the app's own origin (the model weights, see server/sttModelRoute.js):
// there is no cloud speech API here, and the recorded audio (a plain Float32Array, see recorder.js) never leaves this process.

env.allowRemoteModels = false // a local model ONLY - never silently falls back to fetching one from the internet
env.allowLocalModels = true
env.localModelPath = STT_MODELS_BASE
env.backends.onnx.wasm.wasmPaths = { wasm: wasmBinaryUrl, mjs: wasmGlueUrl } // same-origin, bundled assets - not the default CDN
// Multi-threaded WASM needs SharedArrayBuffer, which needs a cross-origin-isolated context (COOP+COEP - electron/main.mjs sets
// both on every response; safe here since everything this app loads is same-origin already). Falls back to 1 if that ever isn't
// true (an older Electron, or the headers not applying for some reason) rather than silently failing to instantiate the WASM
// module - correctness over speed.
env.backends.onnx.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
// transformers.js's own "wasm cache" optimization (env.useWasmCache, on by default wherever the Cache API exists) re-fetches the
// .mjs WASM factory itself and re-wraps it as a `blob:` URL, then dynamically imports THAT instead of our own same-origin URL above
// - and a `blob:` module import is exactly what this app's CSP (script-src 'self', no `blob:`, never loosened for this) refuses,
// which silently stalls model loading forever (no error surfaces because the rejection never leaves transformers.js's own retry
// chain). Its guard for this only knows about Service Workers/Chrome extensions, not a strict-CSP desktop app - so it never skips
// the blob step here on its own. Turned off: onnxruntime-web then imports wasmPaths.mjs directly (still same-origin, still local).
env.useWasmCache = false

let loaded = null // { modelId, pipe } - the one model kept warm; a language/model change just replaces it

async function ensureLoaded(modelId, onProgress) {
  if (loaded?.modelId === modelId) return loaded.pipe
  const t0 = performance.now()
  const pipe = await pipeline('automatic-speech-recognition', modelId, { dtype: 'q8', device: 'wasm', progress_callback: onProgress })
  console.debug(`[stt] model init: ${Math.round(performance.now() - t0)}ms (numThreads=${env.backends.onnx.wasm.numThreads})`)
  loaded = { modelId, pipe }
  return pipe
}

self.onmessage = async (e) => {
  const { id, type, modelId } = e.data
  try {
    if (type === 'load') {
      await ensureLoaded(modelId, (progress) => self.postMessage({ id, type: 'progress', progress }))
      self.postMessage({ id, type: 'ready' })
    } else if (type === 'transcribe') {
      const pipe = await ensureLoaded(modelId)
      const { language, audio } = e.data
      const t0 = performance.now()
      // no_repeat_ngram_size: on quiet/ambiguous audio (silence, background noise) Whisper can fall into a decoding loop,
      // repeating the same short phrase for its entire token budget - a real failure mode profiled while testing this, not a
      // hypothetical one, and it turns a few-second transcription into 15-20+ seconds. Banning any 3-word phrase from repeating
      // bounds that worst case; it does not shorten or alter a normal, non-repeating answer, so real speech is unaffected.
      const result = await pipe(audio, { language: language === 'auto' ? null : language, task: 'transcribe', no_repeat_ngram_size: 3 })
      console.debug(`[stt] inference: ${Math.round(performance.now() - t0)}ms for ${(audio.length / 16000).toFixed(1)}s of audio`)
      self.postMessage({ id, type: 'result', text: String(result?.text ?? '').trim() })
    } else if (type === 'dispose') {
      loaded = null
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || String(err) })
  }
}
