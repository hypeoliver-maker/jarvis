// Microphone capture for voice input: records from the default mic at 16 kHz mono - exactly what Whisper expects, so the audio
// never needs a separate resampling step before it reaches the model. Browser-only (getUserMedia, AudioContext, AudioWorklet): this
// file is never imported by core/, and none of it ever sends the audio anywhere but into the local model (whisper.worker.js).
//
// Errors are thrown as SttError with a `.code` matching core/services/stt/state.js's STT_ERRORS, so the UI shows one clear sentence
// whatever went wrong (permission denied, no device, or a device already in use by another app).

const SAMPLE_RATE = 16000
// `?no-inline` forces Vite to always emit this as a real same-origin file (`jarvis://app/assets/pcmWorklet-*.js`) instead of a
// `data:` URL - the worklet is tiny, so the production build would otherwise inline it, and `audioWorklet.addModule()` cannot load
// a `data:` module under the app's CSP (`script-src 'self'`, no `data:` - never loosened for this, see electron/main.mjs).
const workletUrl = new URL('./pcmWorklet.js?no-inline', import.meta.url)

export class SttError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function mapGetUserMediaError(e) {
  const name = e?.name ?? ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return new SttError('permission-denied', 'Microphone access was denied.')
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return new SttError('no-microphone', 'No microphone was found.')
  return new SttError('mic-busy', e?.message || 'Could not start the microphone.')
}

/** Does this window support what recording needs? Checked before ever showing a mic button as usable. */
export const micSupported = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext !== 'undefined' && typeof AudioWorkletNode !== 'undefined' && typeof Worker !== 'undefined'

/**
 * Starts recording. Resolves once the microphone is live.
 * @param {{ maxSeconds?: number, onAutoStop?: () => void }} [opts]  onAutoStop fires once `maxSeconds` is reached; the caller decides
 *   what to do (normally: call stop() itself, exactly as if the user had clicked stop - recording is never sent without that).
 * @returns {Promise<{ stop: () => Promise<{audio: Float32Array, sampleRate: number, durationMs: number}>, cancel: () => void }>}
 */
export async function startRecording({ maxSeconds = 30, onAutoStop } = {}) {
  if (!micSupported()) throw new SttError('engine-unsupported', 'Voice input is not supported in this window.')

  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
  } catch (e) {
    throw mapGetUserMediaError(e)
  }

  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    await ctx.audioWorklet.addModule(workletUrl)
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop())
    await ctx.close().catch(() => {})
    throw new SttError('engine-unsupported', e?.message || 'Could not start the audio pipeline.')
  }

  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'pcm-recorder', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
  const chunks = []
  let totalSamples = 0
  node.port.onmessage = (e) => {
    chunks.push(e.data)
    totalSamples += e.data.length
  }
  source.connect(node)

  let done = false
  const teardown = () => {
    if (done) return
    done = true
    clearTimeout(autoStopTimer)
    node.port.onmessage = null
    source.disconnect()
    node.disconnect()
    stream.getTracks().forEach((t) => t.stop())
  }
  const assemble = () => {
    const audio = new Float32Array(totalSamples)
    let offset = 0
    for (const c of chunks) {
      audio.set(c, offset)
      offset += c.length
    }
    return { audio, sampleRate: SAMPLE_RATE, durationMs: Math.round((totalSamples / SAMPLE_RATE) * 1000) }
  }

  const autoStopTimer = setTimeout(() => onAutoStop?.(), maxSeconds * 1000)

  return {
    async stop() {
      teardown()
      const result = assemble()
      await ctx.close().catch(() => {})
      return result
    },
    cancel() {
      teardown()
      ctx.close().catch(() => {})
    },
  }
}
