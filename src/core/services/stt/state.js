// The microphone button's state machine. Exactly the four states the UI shows - idle, listening, processing, error - and the pure
// transitions between them. No browser APIs here (no MediaRecorder, no Worker): src/app/hooks/useSpeechToText.js drives this reducer
// from real microphone/engine events, so the state logic itself is unit-testable without a microphone or a model.
//
//   idle --start--> listening --stop--> processing --result--> idle
//                   listening --cancel-------------------------> idle   (dropped without transcribing)
//                   (any state) --error--> error --reset--> idle

export const STT_STATES = ['idle', 'listening', 'processing', 'error']

export const initialSttState = { status: 'idle', transcript: '', error: null }

/** Maps a raw failure into one clear sentence and a stable code, so the UI and tests do not depend on an engine's own wording. */
export const STT_ERRORS = {
  'permission-denied': 'Microphone access was denied. Allow the microphone for JARVIS in your browser or Windows privacy settings, then try again.',
  'no-microphone': 'No microphone was found. Connect one and try again.',
  'mic-busy': 'The microphone could not be started (it may be in use by another app).',
  'engine-unsupported': 'Voice input is not supported in this window (it needs Web Workers and microphone access).',
  'model-unavailable': 'The speech model is not installed yet. Open Settings > Voice input to download it.',
  'model-load-failed': 'The speech model could not be loaded. Check the file was downloaded fully and try again.',
  'transcribe-failed': 'Speech recognition failed. Try again.',
  'too-short': 'That was too short to recognise. Hold the mic button a little longer.',
  aborted: null, // the user cancelled - not an error state, handled by 'cancel'
}

export const sttErrorMessage = (code) => STT_ERRORS[code] ?? 'Voice input failed.'

/**
 * @param {{status: string, transcript: string, error: object|null}} state
 * @param {{type: 'start'|'stop'|'result'|'error'|'cancel'|'reset', text?: string, code?: string, message?: string}} action
 */
export function sttReducer(state, action) {
  switch (action.type) {
    case 'start':
      return state.status === 'idle' || state.status === 'error' ? { status: 'listening', transcript: '', error: null } : state
    case 'stop':
      return state.status === 'listening' ? { ...state, status: 'processing' } : state
    case 'result':
      return state.status === 'processing' ? { status: 'idle', transcript: action.text ?? '', error: null } : state
    case 'cancel':
      return state.status === 'listening' || state.status === 'processing' ? { ...state, status: 'idle' } : state
    case 'error': {
      const code = action.code ?? 'transcribe-failed'
      const base = sttErrorMessage(code)
      // The canned sentence stays the headline (stable wording tests/users can rely on); the engine's own detail, when there is
      // one, is appended rather than replacing it - a generic code like 'model-load-failed' can hide several distinct causes
      // (missing file, corrupt download, wrong path, backend init failure...) and swallowing that detail has cost real debugging
      // time (see JARVIS/HANDOFF). No detail (e.g. permission-denied, whose raw text is already just the canned sentence) means
      // nothing is appended.
      const detail = action.message && !base.includes(action.message) ? ` (${action.message})` : ''
      return { status: 'error', transcript: state.transcript, error: { code, message: base + detail } }
    }
    case 'reset':
      return initialSttState
    default:
      return state
  }
}
