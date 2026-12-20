// Speech-to-text configuration: which local model(s) JARVIS can use, what files a model needs, and the user-facing settings.
// Kept as data, separate from the engine code (src/app/services/stt/) - swapping the default model or adding another one never
// touches app logic. Pure: no browser APIs, so it is unit-testable and usable from Node scripts (the model downloader) too.

/** Local Whisper models JARVIS knows how to fetch and run. `repo` is the Hugging Face repo the ONNX build lives in (onnx-community
 * ports OpenAI's Whisper checkpoints); `dtype` picks the quantized weight variant (q8 = int8, a good size/accuracy balance on CPU). */
export const STT_MODELS = [
  { id: 'whisper-small-q8', label: 'Whisper Small (int8)', repo: 'onnx-community/whisper-small', dtype: 'q8', sizeMB: 250, note: 'default - good accuracy for many languages including Danish, a few seconds per sentence on CPU' },
  { id: 'whisper-base-q8', label: 'Whisper Base (int8)', repo: 'onnx-community/whisper-base', dtype: 'q8', sizeMB: 80, note: 'smaller and faster, less accurate' },
]

export const DEFAULT_STT_MODEL_ID = STT_MODELS[0].id
export const sttModelById = (id) => STT_MODELS.find((m) => m.id === id) ?? STT_MODELS.find((m) => m.id === DEFAULT_STT_MODEL_ID)

// The ONNX weight file name a "dtype" corresponds to on a Hugging Face onnx-community repo. Must match @huggingface/transformers's
// own DEFAULT_DTYPE_SUFFIX_MAPPING (src/utils/dtypes.js) - it names the exact files it will request at runtime, so a name we do not
// download here is simply never found. 'q8' (our default) is int8 dynamic quantization, filed under "_quantized", not "_q8".
const DTYPE_SUFFIX = { fp32: '', fp16: '_fp16', int8: '_int8', uint8: '_uint8', q8: '_quantized', q4: '_q4', bnb4: '_bnb4' }

// Files that make up a model, relative to its repo root (dtype is substituted in). The whole file lives under one folder per model
// (locally: models/stt/<modelId>/...; on the Hugging Face repo: the same relative paths). `required` files must exist for the model
// to be considered ready; the rest are optional per-model (not every tokenizer ships every file).
export function modelFileList(model) {
  const suffix = DTYPE_SUFFIX[model.dtype] ?? `_${model.dtype}`
  return [
    { path: 'config.json', required: true },
    { path: 'generation_config.json', required: true },
    { path: 'preprocessor_config.json', required: true },
    { path: 'tokenizer_config.json', required: true },
    { path: 'tokenizer.json', required: true },
    { path: 'special_tokens_map.json', required: false },
    { path: 'normalizer.json', required: false },
    { path: 'vocab.json', required: false },
    { path: 'merges.txt', required: false },
    { path: 'added_tokens.json', required: false },
    { path: `onnx/encoder_model${suffix}.onnx`, required: true },
    { path: `onnx/decoder_model_merged${suffix}.onnx`, required: true },
  ]
}

/** Where a model's file lives on Hugging Face (the download script's only network target: one fixed, well-known host). */
export const hfModelUrl = (model, filePath) => `https://huggingface.co/${model.repo}/resolve/main/${filePath}`

/** Where the running app finds a downloaded model: a same-origin path both the Vite dev server and the desktop app serve locally
 * (server/sttModelRoute.js). Never a machine path - the OS-level folder it is read from is resolved once, in one place, per runtime
 * (the project's models/stt/ folder in dev, the app's own data folder when packaged; see electron/main.mjs). */
export const STT_MODELS_BASE = '/api/stt-models/'

export const LANGUAGE_OPTIONS = [
  { id: 'auto', label: 'Auto-detect' },
  { id: 'da', label: 'Dansk' },
  { id: 'en', label: 'English' },
  { id: 'de', label: 'Deutsch' },
  { id: 'sv', label: 'Svenska' },
  { id: 'no', label: 'Norsk' },
]
const LANGUAGE_IDS = LANGUAGE_OPTIONS.map((l) => l.id)

export const DEFAULT_STT_SETTINGS = {
  enabled: true, // voice input offered at all (the mic button); off hides it entirely
  modelId: DEFAULT_STT_MODEL_ID,
  language: 'auto', // 'auto' lets Whisper detect it; forcing one is faster and more reliable for a language you always speak
  maxRecordSeconds: 30, // a safety cap - press-to-talk still needs a hard stop so a stuck mic can't record forever
}

/** Merges stored STT settings over the defaults, discarding anything malformed (same shape as sanitizeSettings). */
export function sanitizeSttSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const d = DEFAULT_STT_SETTINGS
  return {
    enabled: typeof s.enabled === 'boolean' ? s.enabled : d.enabled,
    modelId: STT_MODELS.some((m) => m.id === s.modelId) ? s.modelId : d.modelId,
    language: LANGUAGE_IDS.includes(s.language) ? s.language : d.language,
    maxRecordSeconds: Number.isFinite(s.maxRecordSeconds) && s.maxRecordSeconds >= 5 && s.maxRecordSeconds <= 120 ? s.maxRecordSeconds : d.maxRecordSeconds,
  }
}
