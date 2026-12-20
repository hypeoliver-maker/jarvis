// Which local model the terminal's AI uses, and how to talk to each kind of model. Data only (no browser or network code), so a new model
// is a config edit here, not a code change in the client (services/ai/ollama.js) or the pipeline (terminal/ai.js).

/** Installed models to prefer, best first; each entry matches a model name by prefix, case-insensitively ("llama3" matches "llama3:latest").
 * The first one that is installed wins; if none is, the client falls back to the first model Ollama lists. */
export const MODEL_PREFERENCE = ['gpt-oss:20b', 'llama3']

/** The model to tell the user to install when there is none. */
export const DEFAULT_MODEL = MODEL_PREFERENCE[0]

/**
 * Per-model request tweaks, matched by name. Anything a model family needs that others reject goes here, never in the client.
 *   request         extra top-level fields for Ollama's /api/chat
 *   keepAlive       how long Ollama keeps the model in memory after a request (default in services/ai/ollama.js). A 13 GB model takes ~15 s to
 *                   load, so a gpt-oss user should not pay that again after a coffee break
 *   reasoningTokens extra reply budget for models that "think" before answering: their reasoning is counted against `num_predict`, so a
 *                   cap sized for a plain answer can be spent before the answer starts (measured with gpt-oss:20b: the planner's 300-token
 *                   call used 282 with default reasoning and came back cut off)
 */
export const MODEL_PROFILES = [
  // gpt-oss always reasons (it cannot be switched off, only turned down): "low" keeps the answer quality and cuts a 5-15 s wait to 2-5 s.
  { match: /^gpt-oss/i, request: { think: 'low' }, reasoningTokens: 400, keepAlive: '30m' },
]

export const profileFor = (model) => MODEL_PROFILES.find((p) => p.match.test(model)) ?? {}

/** The model to use among the installed `names`: the first preference that is installed, else the first installed, else undefined. */
export function chooseModel(names, preference = MODEL_PREFERENCE) {
  for (const want of preference) {
    const hit = names.find((n) => n.toLowerCase().startsWith(want.toLowerCase()))
    if (hit) return hit
  }
  return names[0]
}
