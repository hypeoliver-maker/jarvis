import { cleanText } from './sanitize.js'
import { EGRESS, INJECT, isNamespaceId, MemoryError, requireEnv } from './schema.js'

// A namespace is user-owned configuration: a named place for memory items with a policy (Phase 3, HANDOFF/05). It belongs to exactly ONE
// environment for good (decision D8): the pair (env, id) is what identifies it, so `gmail` may exist once in `real` and once in `dummy`, and
// they are unrelated. The policy says whether its items may ever leave this computer (egress), whether they are put in front of a model
// automatically (inject), and whether an assistant may write into it under a standing rule (assistantWritable). Only the user changes any of it.

const SETTINGS = new Set(['env', 'id', 'label', 'egress', 'inject', 'assistantWritable'])
const LABEL_MAX = 60
const invalid = (message) => new MemoryError('invalid_namespace', message)

/**
 * @param {{ env: string, id: string, label?: string, egress?: string, inject?: string, assistantWritable?: boolean }} spec
 * @returns {{ env: string, id: string, label: string, egress: string, inject: string, assistantWritable: boolean }}
 */
export function normalizeNamespace(spec) {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) throw invalid('a namespace must be an object')
  for (const key of Object.keys(spec)) if (!SETTINGS.has(key)) throw invalid(`a namespace has no setting called "${key}"`)
  const env = requireEnv(spec.env)
  if (!isNamespaceId(spec.id)) throw invalid('a namespace id is 1-40 lower-case letters, digits and hyphens, starting with a letter')
  const { egress = 'local-only', inject = 'retrieved', assistantWritable = false } = spec
  if (!EGRESS.includes(egress)) throw invalid(`egress must be one of ${EGRESS.join(', ')}`)
  if (!INJECT.includes(inject)) throw invalid(`inject must be one of ${INJECT.join(', ')}`)
  if (typeof assistantWritable !== 'boolean') throw invalid('assistantWritable must be true or false')
  let label = spec.id
  if (spec.label !== undefined) {
    const cleaned = cleanText(spec.label, { max: LABEL_MAX })
    if (!cleaned.ok) throw invalid(`the label is not valid: ${cleaned.message}`)
    label = cleaned.text
  }
  return { env, id: spec.id, label, egress, inject, assistantWritable }
}

/** `existing` with `patch` applied. A namespace never changes its environment or its id: not even to what it already is. */
export function mergeNamespace(existing, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw invalid('a namespace change must be an object')
  if (Object.hasOwn(patch, 'env') || Object.hasOwn(patch, 'id')) throw invalid('a namespace never changes its environment or its id')
  return normalizeNamespace({ ...existing, ...patch })
}

const DEFAULTS = [
  { id: 'profile', label: 'Profile', inject: 'standing' },
  { id: 'preferences', label: 'Preferences', inject: 'standing' },
  { id: 'general', label: 'General', inject: 'retrieved' },
]

/** The namespaces a fresh environment starts with. */
export function defaultsFor(env) {
  requireEnv(env)
  return DEFAULTS.map((spec) => normalizeNamespace({ env, ...spec }))
}
