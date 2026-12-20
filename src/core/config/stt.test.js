import { describe, expect, it } from 'vitest'
import { sanitizeSettings } from './settings.js'
import { DEFAULT_STT_MODEL_ID, DEFAULT_STT_SETTINGS, hfModelUrl, LANGUAGE_OPTIONS, modelFileList, sanitizeSttSettings, sttModelById, STT_MODELS } from './stt.js'

describe('STT_MODELS', () => {
  it('has a real default that is in the catalog', () => {
    expect(STT_MODELS.some((m) => m.id === DEFAULT_STT_MODEL_ID)).toBe(true)
  })

  it('every model has the fields the downloader and the engine both need', () => {
    for (const m of STT_MODELS) {
      expect(m).toMatchObject({ id: expect.any(String), label: expect.any(String), repo: expect.stringMatching(/^[\w-]+\/[\w.-]+$/), dtype: expect.any(String), sizeMB: expect.any(Number) })
    }
  })

  it('sttModelById finds a model, and falls back to the default for an unknown id', () => {
    expect(sttModelById(DEFAULT_STT_MODEL_ID).id).toBe(DEFAULT_STT_MODEL_ID)
    expect(sttModelById('nonsense').id).toBe(DEFAULT_STT_MODEL_ID)
    expect(sttModelById(undefined).id).toBe(DEFAULT_STT_MODEL_ID)
  })
})

describe('modelFileList', () => {
  it('maps dtype "q8" to the "_quantized" file suffix Hugging Face and @huggingface/transformers both use for int8', () => {
    const files = modelFileList({ dtype: 'q8' })
    expect(files.find((f) => f.path === 'onnx/encoder_model_quantized.onnx')).toMatchObject({ required: true })
    expect(files.find((f) => f.path === 'onnx/decoder_model_merged_quantized.onnx')).toMatchObject({ required: true })
    expect(files.find((f) => f.path === 'tokenizer.json')).toMatchObject({ required: true })
    expect(files.find((f) => f.path === 'merges.txt')).toMatchObject({ required: false })
  })

  it('gives different weight file names for a different dtype', () => {
    const q4 = modelFileList({ dtype: 'q4' }).map((f) => f.path)
    expect(q4).toContain('onnx/encoder_model_q4.onnx')
    expect(q4).not.toContain('onnx/encoder_model_quantized.onnx')
  })

  it('every model actually shipped in the catalog uses a dtype this map knows about', () => {
    for (const m of STT_MODELS) expect(modelFileList(m).some((f) => f.path.includes('_quantized') || f.path.match(/onnx\/encoder_model_\w+\.onnx/))).toBe(true)
  })
})

describe('hfModelUrl', () => {
  it('points at the fixed, well-known Hugging Face host and the exact repo/path', () => {
    const url = hfModelUrl({ repo: 'onnx-community/whisper-small' }, 'onnx/encoder_model_q8.onnx')
    expect(url).toBe('https://huggingface.co/onnx-community/whisper-small/resolve/main/onnx/encoder_model_q8.onnx')
  })
})

describe('LANGUAGE_OPTIONS', () => {
  it('offers auto-detect and Danish', () => {
    expect(LANGUAGE_OPTIONS.map((l) => l.id)).toContain('auto')
    expect(LANGUAGE_OPTIONS.map((l) => l.id)).toContain('da')
  })
})

describe('sanitizeSttSettings', () => {
  it('keeps a valid value and discards a bad one back to the default', () => {
    expect(sanitizeSttSettings({ enabled: false, language: 'da', maxRecordSeconds: 15 })).toEqual({ enabled: false, modelId: DEFAULT_STT_MODEL_ID, language: 'da', maxRecordSeconds: 15 })
    expect(sanitizeSttSettings({ enabled: 'yes', language: 'klingon', maxRecordSeconds: 999, modelId: 'not-a-model' })).toEqual(DEFAULT_STT_SETTINGS)
    expect(sanitizeSttSettings(null)).toEqual(DEFAULT_STT_SETTINGS)
    expect(sanitizeSttSettings({})).toEqual(DEFAULT_STT_SETTINGS)
  })

  it('accepts any model actually in the catalog', () => {
    for (const m of STT_MODELS) expect(sanitizeSttSettings({ modelId: m.id }).modelId).toBe(m.id)
  })

  it('rejects a maxRecordSeconds outside the sane range', () => {
    expect(sanitizeSttSettings({ maxRecordSeconds: 4 }).maxRecordSeconds).toBe(DEFAULT_STT_SETTINGS.maxRecordSeconds)
    expect(sanitizeSttSettings({ maxRecordSeconds: 121 }).maxRecordSeconds).toBe(DEFAULT_STT_SETTINGS.maxRecordSeconds)
    expect(sanitizeSttSettings({ maxRecordSeconds: 5 }).maxRecordSeconds).toBe(5)
    expect(sanitizeSttSettings({ maxRecordSeconds: 120 }).maxRecordSeconds).toBe(120)
  })
})

describe('sanitizeSettings integrates stt without disturbing the rest', () => {
  it('carries stt settings through and sanitizes them the same way', () => {
    const s = sanitizeSettings({ clock24h: false, stt: { enabled: false, language: 'da' } })
    expect(s.clock24h).toBe(false)
    expect(s.stt).toEqual({ enabled: false, modelId: DEFAULT_STT_MODEL_ID, language: 'da', maxRecordSeconds: DEFAULT_STT_SETTINGS.maxRecordSeconds })
  })

  it('defaults stt when it is missing entirely (old saved settings)', () => {
    expect(sanitizeSettings({ clock24h: false }).stt).toEqual(DEFAULT_STT_SETTINGS)
  })
})
