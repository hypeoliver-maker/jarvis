import { describe, expect, it } from 'vitest'
import { initialSttState, STT_STATES, sttErrorMessage, sttReducer } from './state.js'

const at = (state, action) => sttReducer(state, action)

describe('sttReducer: the four visible states', () => {
  it('starts idle', () => {
    expect(initialSttState.status).toBe('idle')
  })

  it('exactly idle, listening, processing, error - nothing else', () => {
    expect(STT_STATES).toEqual(['idle', 'listening', 'processing', 'error'])
  })

  it('idle -> listening -> processing -> idle (with the transcript) is the normal path', () => {
    let s = initialSttState
    s = at(s, { type: 'start' })
    expect(s.status).toBe('listening')
    s = at(s, { type: 'stop' })
    expect(s.status).toBe('processing')
    s = at(s, { type: 'result', text: 'hvor meget er min krypto værd' })
    expect(s).toEqual({ status: 'idle', transcript: 'hvor meget er min krypto værd', error: null })
  })

  it('cancel from listening drops back to idle without a transcript', () => {
    const s = at(at(initialSttState, { type: 'start' }), { type: 'cancel' })
    expect(s).toMatchObject({ status: 'idle', transcript: '' })
  })

  it('cancel from processing also returns to idle (an in-flight transcription is abandoned)', () => {
    const processing = at(at(initialSttState, { type: 'start' }), { type: 'stop' })
    expect(at(processing, { type: 'cancel' }).status).toBe('idle')
  })

  it('an error from any state goes to error, with a code and a message', () => {
    for (const from of [initialSttState, at(initialSttState, { type: 'start' }), at(at(initialSttState, { type: 'start' }), { type: 'stop' })]) {
      const s = at(from, { type: 'error', code: 'permission-denied' })
      expect(s.status).toBe('error')
      expect(s.error).toEqual({ code: 'permission-denied', message: sttErrorMessage('permission-denied') })
    }
  })

  it('reset from error goes back to a clean idle', () => {
    const errored = at(initialSttState, { type: 'error', code: 'no-microphone' })
    expect(at(errored, { type: 'reset' })).toEqual(initialSttState)
  })

  it('ignores an action that does not make sense from the current state, instead of jumping states', () => {
    expect(at(initialSttState, { type: 'stop' })).toBe(initialSttState) // not listening yet
    expect(at(initialSttState, { type: 'result', text: 'x' })).toBe(initialSttState) // nothing was being processed
    const listening = at(initialSttState, { type: 'start' })
    expect(at(listening, { type: 'start' })).toBe(listening) // already listening
  })

  it('can start again after an error (the mic button is not stuck)', () => {
    const errored = at(initialSttState, { type: 'error', code: 'transcribe-failed' })
    expect(at(errored, { type: 'start' }).status).toBe('listening')
  })

  it('an unknown action type is a no-op', () => {
    expect(at(initialSttState, { type: 'whatever' })).toBe(initialSttState)
  })
})

describe('sttErrorMessage', () => {
  it('gives a clear, distinct sentence for permission denial, a missing mic, and a missing model', () => {
    expect(sttErrorMessage('permission-denied')).toMatch(/denied/i)
    expect(sttErrorMessage('no-microphone')).toMatch(/no microphone/i)
    expect(sttErrorMessage('model-unavailable')).toMatch(/not installed/i)
    expect(sttErrorMessage('engine-unsupported')).toMatch(/not supported/i)
  })

  it('falls back to a generic message for an unknown code', () => {
    expect(sttErrorMessage('something-new')).toBe('Voice input failed.')
    expect(sttErrorMessage(undefined)).toBe('Voice input failed.')
  })

  it('every message is a distinct, non-empty sentence (no copy-paste duplicates)', () => {
    const real = ['permission-denied', 'no-microphone', 'mic-busy', 'engine-unsupported', 'model-unavailable', 'model-load-failed', 'transcribe-failed', 'too-short']
    const messages = real.map(sttErrorMessage)
    expect(new Set(messages).size).toBe(messages.length)
    expect(messages.every((m) => m.length > 10)).toBe(true)
  })
})
