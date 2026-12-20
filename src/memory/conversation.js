import { requireEnv } from './schema.js'

// The conversation log (Phase 3.3, HANDOFF/05): "a record of what was said, not truth" - kept apart from memory items on purpose (the
// design's three things, never conflated: conversation log, memory items, derived data). It sits on the SAME platform.records line
// store 3.1 built, but with its OWN, simpler line format: one self-contained JSON object per turn, no hash chain. A conversation log is
// lower stakes than the memory journal (nobody is asked to trust it the way a memory item is), so a single bad line is just skipped,
// never a reason to quarantine everything after it.
//
// One collection per conversation (`conv-<env>-<id>`), plus one shared index collection (`conversations`, env on every line, folded to
// the newest entry per id - the same "last write wins" reading state.js's applyEntry uses for a namespace). A conversation must be
// started (which writes it into the index) before anything can be appended to it: the index is not a cache of the logs, it is what
// makes "one conversation log per conversation" a real, checked rule rather than a convention.
//
// What a turn holds, deliberately narrow: the user's text, the assistant's FINAL text, the run id, a status, which TOOLS ran and their
// status only (never their arguments or their raw result - a model's tool output is exactly the kind of untrusted text the rest of
// Phase 3 is careful never to trust silently), a sensitivity tag the caller sets, and an opaque reference to the context manifest that
// produced the answer (phase 3.4 defines what a manifest actually is; here it is just a string the caller hands back later).

const INDEX_COLLECTION = 'conversations'
const STATUSES = new Set(['ok', 'error', 'empty'])
const SENSITIVITIES = new Set(['normal', 'sensitive'])
const TEXT_MAX = 8_000 // a whole answer, not a memory item's 300 chars (core/config-free on purpose: this is not core/, and template-safe)
const RUN_ID = /^[A-Za-z0-9._:-]{1,128}$/
const TOOL_NAME = /^[a-z][a-z0-9_.-]{0,79}$/
const TOOL_KEYS = new Set(['name', 'status'])
const MAX_TOOLS = 8

export const DEFAULT_HISTORY_MESSAGES = 4 // matches core/terminal/ai.js's HISTORY_MESSAGES: two exchanges
export const DEFAULT_HISTORY_CLIP = 350 // matches core/terminal/ai.js's HISTORY_CLIP

export class ConversationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ConversationError'
    this.code = code
  }
}
const fail = (code, message) => {
  throw new ConversationError(code, message)
}
const unavailable = () => new ConversationError('store_unavailable', 'The conversation log could not be reached.')

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const turnsCollection = (env, id) => `conv-${env}-${id}`

function checkText(value, field, { max = TEXT_MAX, min = 0 } = {}) {
  if (typeof value !== 'string' || value.length < min || value.length > max) fail('invalid_text', `${field} must be a string of at most ${max} characters${min ? ` (at least ${min})` : ''}.`)
  return value
}

function checkTools(value) {
  if (!Array.isArray(value) || value.length > MAX_TOOLS) fail('invalid_tools', `tools must be an array of at most ${MAX_TOOLS} entries.`)
  return value.map((entry) => {
    if (!isPlain(entry) || Object.keys(entry).some((k) => !TOOL_KEYS.has(k))) fail('invalid_tools', 'a tool entry holds only { name, status } - never arguments or a raw result.')
    if (typeof entry.name !== 'string' || !TOOL_NAME.test(entry.name)) fail('invalid_tools', 'a tool name must be a lower-case dotted id.')
    if (typeof entry.status !== 'string' || !entry.status || entry.status.length > 40) fail('invalid_tools', 'a tool status must be a short string.')
    return { name: entry.name, status: entry.status }
  })
}

/** Validates and normalizes one turn draft. Never touches storage. */
function normalizeTurn(draft) {
  if (!isPlain(draft)) fail('invalid_turn', 'a turn must be an object.')
  const env = requireEnv(draft.env)
  if (typeof draft.conversationId !== 'string' || !draft.conversationId) fail('invalid_turn', 'conversationId is required.')
  if (typeof draft.runId !== 'string' || !RUN_ID.test(draft.runId)) fail('invalid_turn', 'runId must be a short id.')
  if (!STATUSES.has(draft.status)) fail('invalid_status', `status must be one of ${[...STATUSES].join(', ')}.`)
  const userText = checkText(draft.userText, 'userText', { min: 1 })
  const assistantText = checkText(draft.assistantText ?? '', 'assistantText')
  if (draft.status === 'ok' && !assistantText.trim()) fail('invalid_status', 'status "ok" needs a non-empty assistantText; use "empty" when there is no textual answer.')
  const tools = checkTools(draft.tools ?? [])
  const sensitivity = draft.sensitivity ?? 'normal'
  if (!SENSITIVITIES.has(sensitivity)) fail('invalid_sensitivity', `sensitivity must be one of ${[...SENSITIVITIES].join(', ')}.`)
  if (draft.manifestRef !== null && draft.manifestRef !== undefined && typeof draft.manifestRef !== 'string') fail('invalid_turn', 'manifestRef must be a string or null.')
  return { env, conversationId: draft.conversationId, runId: draft.runId, status: draft.status, userText, assistantText, tools, sensitivity, manifestRef: draft.manifestRef ?? null }
}

/** One line of the turn collection, parsed and checked against the conversation it claims to belong to. Anything that does not parse,
 * does not shape up, or names the wrong environment or conversation is silently skipped: a corrupt or foreign line is simply not
 * trusted, never a reason to stop reading the lines around it. */
function parseTurnLine(line, env, conversationId, seq) {
  let obj
  try {
    obj = JSON.parse(line)
  } catch {
    return null
  }
  if (!isPlain(obj) || obj.env !== env || obj.conversationId !== conversationId) return null
  try {
    return { seq, at: obj.at, ...normalizeTurn(obj) }
  } catch {
    return null
  }
}

/** One line of the index, folded "last write wins" per (env, id) - the same rule state.js's ns.set uses for a namespace. */
function parseIndexLine(line) {
  let obj
  try {
    obj = JSON.parse(line)
  } catch {
    return null
  }
  if (!isPlain(obj) || typeof obj.id !== 'string' || !obj.id || !['real', 'dummy'].includes(obj.env) || !Number.isFinite(obj.startedAt) || !Number.isFinite(obj.lastActivityAt) || !Number.isInteger(obj.turnCount)) return null
  return obj
}

/**
 * @param {{ lines: object, now?: () => number, ids: { conversation: () => string } }} deps `lines` is a platform.records handle.
 * @returns {{ startConversation, append, turns, recent, conversations }}
 */
export function createConversationLog({ lines, now = Date.now, ids }) {
  async function readIndex() {
    let raw
    try {
      raw = await lines.readAll(INDEX_COLLECTION)
    } catch {
      throw unavailable()
    }
    const byKey = new Map()
    for (const line of raw) {
      const entry = parseIndexLine(line)
      if (entry) byKey.set(`${entry.env}/${entry.id}`, entry)
    }
    return byKey
  }

  async function startConversation(env) {
    requireEnv(env)
    const id = ids.conversation()
    const at = now()
    const entry = { v: 1, env, id, startedAt: at, lastActivityAt: at, turnCount: 0 }
    try {
      await lines.append(INDEX_COLLECTION, JSON.stringify(entry))
    } catch {
      throw unavailable()
    }
    return { id, startedAt: at }
  }

  async function append(draft) {
    const turn = normalizeTurn(draft)
    const index = await readIndex()
    const existing = index.get(`${turn.env}/${turn.conversationId}`)
    if (!existing) fail('unknown_conversation', 'That conversation was never started: call startConversation() first.')
    const at = now()
    const entry = { v: 1, at, ...turn }
    try {
      await lines.append(turnsCollection(turn.env, turn.conversationId), JSON.stringify(entry))
    } catch {
      throw unavailable()
    }
    // The index is a convenience, not the source of truth (turns() always reads the real collection): a failure here never undoes, and
    // never fails, an append that already succeeded - it simply leaves a stale entry that the next successful append corrects.
    try {
      await lines.append(INDEX_COLLECTION, JSON.stringify({ ...existing, lastActivityAt: at, turnCount: existing.turnCount + 1 }))
    } catch {
      // recorded nowhere but the log line above; a later append or a rebuild of the index can repair this
    }
    return { at }
  }

  async function turns(env, conversationId) {
    requireEnv(env)
    let raw
    try {
      raw = await lines.readAll(turnsCollection(env, conversationId))
    } catch {
      throw unavailable()
    }
    const out = []
    raw.forEach((line, i) => {
      const parsed = parseTurnLine(line, env, conversationId, i + 1)
      if (parsed) out.push(parsed)
    })
    return out
  }

  async function recent(env, conversationId, opts) {
    return recentMessages(await turns(env, conversationId), opts)
  }

  async function conversations(env) {
    requireEnv(env)
    const index = await readIndex()
    return [...index.values()]
      .filter((c) => c.env === env)
      .sort((a, b) => a.lastActivityAt - b.lastActivityAt)
      .map(({ id, startedAt, lastActivityAt, turnCount }) => ({ id, startedAt, lastActivityAt, turnCount }))
  }

  return Object.freeze({ startConversation, append, turns, recent, conversations })
}

/**
 * Flattens whole exchanges into the { role, content }[] shape core/terminal/ai.js's chat calls take - never a dangling half, matching
 * (and replacing, once a later phase wires it in) usableHistory() there. `messages` is rounded DOWN to a whole number of exchanges, so
 * an odd budget can never end with a lone user or assistant message. "empty" and "error" turns, and - unless asked for - "sensitive"
 * ones, are skipped entirely: a turn either contributes both its messages or none of them.
 * @param {object[]} allTurns  as returned by turns() (or any array shaped the same way), oldest first
 * @param {{ messages?: number, clip?: number, includeSensitive?: boolean }} [opts]
 * @returns {{ role: 'user'|'assistant', content: string }[]}
 */
export function recentMessages(allTurns, { messages = DEFAULT_HISTORY_MESSAGES, clip = DEFAULT_HISTORY_CLIP, includeSensitive = false } = {}) {
  const usable = (allTurns ?? []).filter((t) => t.status === 'ok' && (includeSensitive || t.sensitivity !== 'sensitive'))
  const exchangeCount = Math.max(0, Math.floor(messages / 2))
  const out = []
  for (const t of usable.slice(-exchangeCount)) {
    out.push({ role: 'user', content: t.userText.slice(0, clip) })
    out.push({ role: 'assistant', content: t.assistantText.slice(0, clip) })
  }
  return out
}
