import { describe, expect, it } from 'vitest'
import { chooseModel, DEFAULT_MODEL, MODEL_PREFERENCE, MODEL_PROFILES, profileFor } from './ai.js'

describe('chooseModel', () => {
  it('prefers gpt-oss:20b over Llama when both are installed, whatever the order Ollama lists them in', () => {
    expect(chooseModel(['llama3:latest', 'gpt-oss:20b'])).toBe('gpt-oss:20b')
    expect(chooseModel(['gpt-oss:20b', 'llama3:latest'])).toBe('gpt-oss:20b')
  })

  it('falls back to a Llama 3 variant, then to whatever is first, then to nothing', () => {
    expect(chooseModel(['mistral:latest', 'llama3.1:8b'])).toBe('llama3.1:8b')
    expect(chooseModel(['gemma:2b', 'mistral:latest'])).toBe('gemma:2b')
    expect(chooseModel([])).toBeUndefined()
  })

  it('takes the preference list as data, so another model is a config change (case-insensitive prefix match)', () => {
    expect(chooseModel(['llama3:latest', 'Qwen3:14b'], ['qwen3'])).toBe('Qwen3:14b')
    expect(chooseModel(['llama3:latest'], ['qwen3'])).toBe('llama3:latest')
  })

  it('the default model to install is the first preference', () => {
    expect(DEFAULT_MODEL).toBe(MODEL_PREFERENCE[0])
    expect(DEFAULT_MODEL).toBe('gpt-oss:20b')
  })
})

describe('profileFor', () => {
  it('gives gpt-oss a lowered reasoning effort and extra reply budget', () => {
    expect(profileFor('gpt-oss:20b')).toMatchObject({ request: { think: 'low' }, reasoningTokens: expect.any(Number) })
    expect(profileFor('gpt-oss:20b').reasoningTokens).toBeGreaterThan(0)
  })

  it('gives every other model nothing extra - Llama must never be sent `think` (Ollama rejects it for models without thinking)', () => {
    expect(profileFor('llama3:latest')).toEqual({})
    expect(profileFor('mistral:latest')).toEqual({})
  })

  it('every profile is well-formed', () => {
    for (const p of MODEL_PROFILES) {
      expect(p.match).toBeInstanceOf(RegExp)
      expect(typeof p.request).toBe('object')
    }
  })
})
