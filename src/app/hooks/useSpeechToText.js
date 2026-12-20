import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { initialSttState, sttReducer } from '../../core/services/stt/state.js'
import { sttModelById } from '../../core/config/stt.js'
import { micSupported, startRecording } from '../services/stt/recorder.js'
import { whisperEngine } from '../services/stt/whisperEngine.js'
import { platform } from '../../platform/index.js'
import { useSettings } from '../context/SettingsContext.jsx'

const MIN_RECORDING_MS = 300 // shorter than this cannot be real speech - almost always a stray click

/** Every failure the recorder/engine throw is an SttError with a .code (see core/services/stt/state.js) and, usually, a message -
 * the engine's own detail, always forwarded (the reducer appends it to the canned sentence rather than hiding it, since a code
 * alone can mean several different underlying failures). Anything with no code is a bug elsewhere, shown under 'transcribe-failed'. */
const errorAction = (e) => ({ type: 'error', code: e.code ?? 'transcribe-failed', message: e.message })

/**
 * The microphone button's full behaviour: state (idle/listening/processing/error, see core/services/stt/state.js), whether the
 * chosen model is installed, and the record -> transcribe pipeline. Nothing here submits anything - `transcript` is only ever handed
 * to the caller (TerminalTab), which puts it in the input box for the user to review, edit and send like any typed question.
 */
export function useSpeechToText() {
  const { settings } = useSettings()
  const { enabled, modelId, language, maxRecordSeconds } = settings.stt

  const [state, dispatch] = useReducer(sttReducer, initialSttState)
  const [modelReady, setModelReady] = useState(null) // null = not checked yet
  const recorderRef = useRef(null)
  const genRef = useRef(0) // bumped on cancel/new start: a late transcription result from an abandoned attempt is ignored

  const supported = micSupported() && whisperEngine.isSupported()

  const refreshModelStatus = useCallback(async () => {
    const models = await platform.stt.listModels()
    setModelReady(models?.find((m) => m.id === modelId)?.ready ?? false)
  }, [modelId])

  useEffect(() => {
    let cancelled = false
    refreshModelStatus().catch(() => !cancelled && setModelReady(false))
    return () => void (cancelled = true)
  }, [refreshModelStatus])

  // Warm the model in the background as soon as it's usable, instead of waiting for the first recording to pay the cold-load
  // cost (~40s, profiled - WASM backend init plus reading the ONNX graphs). Never blocks or shows anything: a failure here is
  // silently ignored and surfaces naturally, with its real message, the first time the user actually records (whisperEngine.load
  // is idempotent, so this never duplicates work with that later call, whichever finishes loading it first).
  useEffect(() => {
    if (!enabled || !supported || modelReady !== true) return
    whisperEngine.load(modelId, () => {}).catch(() => {})
  }, [enabled, supported, modelReady, modelId])

  const stop = useCallback(async () => {
    const recorder = recorderRef.current
    if (!recorder) return
    recorderRef.current = null
    const myGen = genRef.current
    dispatch({ type: 'stop' })
    try {
      const { audio, durationMs } = await recorder.stop()
      if (myGen !== genRef.current) return // cancelled while stopping
      if (durationMs < MIN_RECORDING_MS) return void dispatch({ type: 'error', code: 'too-short' })

      // A no-op if the preload effect (or an earlier recording) already warmed this model - whisperEngine tracks that itself.
      await whisperEngine.load(modelId, () => {})
      if (myGen !== genRef.current) return
      const text = await whisperEngine.transcribe(audio, { modelId, language })
      if (myGen !== genRef.current) return
      dispatch({ type: 'result', text })
    } catch (e) {
      if (myGen !== genRef.current) return
      dispatch(errorAction(e))
    }
  }, [modelId, language])

  const cancel = useCallback(() => {
    genRef.current++
    recorderRef.current?.cancel()
    recorderRef.current = null
    dispatch({ type: 'cancel' })
  }, [])

  const start = useCallback(async () => {
    if (state.status !== 'idle' && state.status !== 'error') return
    if (!enabled) return
    if (!supported) return void dispatch({ type: 'error', code: 'engine-unsupported' })
    if (modelReady === false) return void dispatch({ type: 'error', code: 'model-unavailable' })

    genRef.current++
    const myGen = genRef.current
    dispatch({ type: 'start' })
    try {
      const recorder = await startRecording({ maxSeconds: maxRecordSeconds, onAutoStop: () => stop() })
      if (myGen !== genRef.current) {
        recorder.cancel() // start() was cancelled/superseded while the microphone was still opening
        return
      }
      recorderRef.current = recorder
    } catch (e) {
      if (myGen !== genRef.current) return
      dispatch(errorAction(e))
    }
  }, [state.status, enabled, supported, modelReady, maxRecordSeconds, stop])

  useEffect(() => () => recorderRef.current?.cancel(), []) // never leave the mic open if the terminal unmounts mid-recording

  return {
    status: state.status,
    transcript: state.transcript,
    error: state.error,
    supported,
    enabled,
    modelId,
    model: sttModelById(modelId),
    modelReady,
    refreshModelStatus,
    start,
    stop,
    cancel,
  }
}
