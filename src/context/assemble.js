import { DEFAULT_BUDGET, estimateSystemTokens, estimateTokens, fitToBudget } from './budget.js'
import { buildManifest } from './manifest.js'
import { retrieveMemories, standingContext } from './retrieve.js'

// The top-level composition (Phase 3.4, HANDOFF/05): assemble(request) -> { ok, history, context, manifest }. Pure and deterministic
// for a given `now` - no store, no model, no I/O, and no import of src/memory/ or the kernel (a ContextSource is handed in; history
// is already whatever the caller decided to reuse from src/memory/conversation.js's recentMessages(), a plain { role, content }[]).
//
// What it does, in order: pull standing context (namespaces the user marked "standing", not ranked - they are always potentially
// useful); pull recalled memory (ranked against the question, excluding whatever standing already carries, so nothing repeats);
// estimate everyone's size; hand it all to budget.js's deterministic fit; and record exactly what happened in a manifest. Eligibility
// (environment, namespace policy, trust, egress, expiry) is entirely retrieve.js's and policy.js's job, applied before this file ever
// sees a candidate - assemble() itself has no filtering logic of its own to get wrong.
//
// The output's `context` is BLOCKS of data ({ slot, label, trust, egress, items }), never a chat message and never a "role": recalled
// and standing text is exactly the untrusted data HANDOFF/05's kernel-seam design says it must stay. Framing these blocks as actual
// messages for a model is the seam's job (3.5, not built), and it already knows to send them as data frames, never as instructions.

const refOf = (item) => `${item.id}@${item.rev}`
const namespaceMapOf = (source) => new Map(source.namespaces().map((n) => [n.id, n]))

function chunkOfItem(item, namespaces) {
  const namespace = namespaces.get(item.namespace)
  return { ref: refOf(item), tokens: estimateTokens(item.text), payload: item, egress: namespace?.egress ?? 'local-only', trust: item.trust }
}

/** The one synthesized stable fact that needs no store at all: today's date, in a locale-free, unambiguous form (this module has no
 * business with the user's locale - that is core/'s territory, and the template rule bans hard-coding one here anyway). */
function dateChunk(now) {
  const text = `Current date: ${new Date(now).toISOString().slice(0, 10)}.`
  return { ref: 'date', tokens: estimateTokens(text), payload: { text }, egress: 'cloud-ok', trust: 'system' }
}

/** Pairs a flat, already whole-exchange-shaped history ({ role, content }[], as recentMessages() produces) into exchange chunks: one
 * chunk per exchange, so budget.js's generic "drop from the end" shrink can only ever remove a whole exchange, never a lone message. A
 * stray odd message at the end (never produced by recentMessages(), but never trusted either) is simply not chunked. */
function historyChunks(history) {
  const pairs = Math.floor((history?.length ?? 0) / 2)
  return Array.from({ length: pairs }, (_, i) => {
    const pair = [history[i * 2], history[i * 2 + 1]]
    return { ref: `history-${i}`, tokens: estimateTokens(pair[0]?.content) + estimateTokens(pair[1]?.content), payload: pair }
  })
}

const LABELS = { stable: 'Stable context', recalled: 'Retrieved memory' }

/** Groups chunks that survived budgeting into blocks, one per (slot, trust, egress) actually present - a block's trust/egress applies
 * uniformly to everything in it, so heterogeneous content never hides behind one label that only fits part of it. */
function blocksOf(slot, chunks) {
  const groups = new Map()
  for (const c of chunks) {
    const key = `${c.trust}|${c.egress}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(c)
  }
  return [...groups.entries()].map(([key, group]) => {
    const [trust, egress] = key.split('|')
    return { slot, label: LABELS[slot] ?? slot, trust, egress, items: group.map((c) => ({ ref: c.ref, text: c.payload.text, ...(c.payload.kind && { kind: c.payload.kind }) })) }
  })
}

/**
 * @param {{ source: import('./sources.js').ContextSource, locality?: 'local'|'cloud', now?: number, question: string,
 *   history?: { role: string, content: string }[], toolNames?: string[], budget?: typeof DEFAULT_BUDGET }} request
 * @returns {{ ok: true, history: object[], context: object[], manifest: object } | { ok: false, reason: string, history: [], context: [], manifest: object }}
 */
export function assemble({ source, locality = 'local', now = Date.now(), question = '', history = [], toolNames = [], budget = DEFAULT_BUDGET }) {
  const namespaces = namespaceMapOf(source)

  const standing = standingContext({ source, now, locality })
  const excludeIds = new Set(standing.items.map((i) => i.id))
  const recalled = retrieveMemories({ source, query: question, now, locality, excludeIds })

  const fit = fitToBudget(
    {
      systemTokens: estimateSystemTokens(toolNames.length, budget),
      questionTokens: estimateTokens(question),
      inRunReserve: budget.inRun,
      stable: [dateChunk(now), ...standing.items.map((i) => chunkOfItem(i, namespaces))],
      recalled: recalled.hits.map((i) => chunkOfItem(i, namespaces)),
      history: historyChunks(history),
    },
    budget,
  )

  const manifest = buildManifest({
    locality,
    stable: fit.ok ? fit.stable : [],
    recalled: fit.ok ? fit.recalled : [],
    history: fit.ok ? fit.history : [],
    dropped: fit.dropped,
    excluded: [...standing.excluded, ...recalled.excluded],
    totals: fit.totals,
    toolNames,
  })

  if (!fit.ok) return { ok: false, reason: fit.reason, history: [], context: [], manifest }
  return { ok: true, history: fit.history.flatMap((c) => c.payload), context: [...blocksOf('stable', fit.stable), ...blocksOf('recalled', fit.recalled)], manifest }
}
