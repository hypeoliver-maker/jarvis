// Deterministic token budgeting (Phase 3.4, HANDOFF/05 "Assembly and budgets"). estimateTokens is the SAME chars/3 convention the
// Ollama provider already measures its prompts with (src/core/services/ai/structuredProtocol.js's own estimateTokens) - reimplemented
// here rather than imported, because src/context/ imports no provider (and no kernel). `promptMax` mirrors that provider's own
// MAX_PROMPT_TOKENS guard (6,200, inside its 8,192-token window): the two numbers are meant to agree, not to be reinvented per module.
//
// The intended priorities, stated plainly (this is the contract; everything below is its implementation):
//   1. System instructions and the current question are NEVER trimmed. If they - plus the in-run reserve - do not fit on their own,
//      the request is rejected safely, before anything else is even attempted (essential_content_too_large; see fitToBudget()).
//   2. Recalled memories are reduced first: lower-scoring, more redundant matches go before a stronger one, whole items only.
//   3. Conversation history is reduced next, oldest exchange first, and always a WHOLE exchange at once - never a lone message.
//   4. Stable context (date, standing preferences/decisions, pinned facts) is reduced only after both of the above are exhausted, and
//      only in the order it was given - the caller's own priority for what stable content matters most, least important last.
//   5. The budget is recalculated after every change (fitToBudget() reflects this in its running totals, not a one-shot estimate).
//
// Mechanically, fitToBudget() is two phases:
//   1. each section (stable, recalled, history) is capped at its OWN sub-budget independently of overall pressure - "up to 500 tokens
//      of recalled memory" is a ceiling on context bloat even when the rest of the prompt has room to spare, not just a fallback.
//   2. only if the total is STILL over the overall cap does anything shrink further, in priority order: recalled, then history, then
//      stable - recalled first because it is the section most likely to hold weak, borderline matches; history next because losing an
//      old exchange costs less than losing a fact the model was actually given for THIS question; stable last, since pinned/standing
//      content was put there because the user asked for it to always be there. Confirmed as of 2026-09-30: kept exactly as designed
//      (both the 600-token history sub-budget and the recalled-before-history-before-stable order), against a newer draft instruction
//      that floated 470 and the reverse order - see HANDOFF/05's "Phase 3 record" for the full reconciliation.
//
// A "chunk" is the shrinkable unit: { ref, tokens, payload }. A whole history exchange is ONE chunk (its `payload` holding both of its
// messages), so shrinking history always drops a whole exchange, never a lone message - the same property recentMessages() in
// src/memory/conversation.js gives by construction, carried through here as an invariant of the data shape, not a special case.

export const DEFAULT_BUDGET = Object.freeze({
  promptMax: 6_200, // mirrors src/core/services/ai/ollamaProvider.js's MAX_PROMPT_TOKENS - the real, measured guard
  windowTokens: 8_192, // informational: the provider's num_ctx (core/services/ai/ollama.js)
  replyReserve: 900, // informational: close to HANDOFF/05's "10% safety margin" of the window (819), given as a flat figure instead
  systemBase: 80, // instructions + protocol overhead with no tools described
  perTool: 140, // additional tokens per tool description (measured range ~130-150: JSON.stringify(name+description+params) / 3)
  stable: 300, // date, profile, pinned facts
  recalled: 500, // retrieved memory items
  history: 600, // conversation history (whole exchanges)
  question: 1_000, // planning size for a typical current question - NOT an enforced ceiling; the real question is never trimmed
  inRun: 1_500, // reserved for in-run tool-result messages, generated after assembly - not trimmed at assembly time
})

/** chars/3, rounded up - the project-wide estimate (three characters to a token, erring low). */
export function estimateTokens(text) {
  return Math.ceil(String(text ?? '').length / 3)
}

/** The system section's estimated size: a fixed base plus a flat per-tool cost, scaled by how many tools the agent has. */
export function estimateSystemTokens(toolCount, budget = DEFAULT_BUDGET) {
  return budget.systemBase + budget.perTool * Math.max(0, Number(toolCount) || 0)
}

const sumTokens = (chunks) => chunks.reduce((s, c) => s + c.tokens, 0)

/** Caps one section at `cap`, dropping from the END (least important last, by the caller's own ordering) until it fits. */
function capSection(chunks, cap, section) {
  const kept = [...(chunks ?? [])]
  const dropped = []
  let tokens = sumTokens(kept)
  while (tokens > cap && kept.length) {
    const removed = kept.pop()
    tokens -= removed.tokens
    dropped.push({ ref: removed.ref, section, reason: 'over_own_budget' })
  }
  return { kept, dropped, tokens }
}

/** Shrinks `fit` (in place) until at least `need` tokens have been freed, or it is empty. Returns what was dropped. */
function shrinkFurther(fit, section, need) {
  const dropped = []
  let freed = 0
  while (freed < need && fit.kept.length) {
    const removed = fit.kept.pop()
    fit.tokens -= removed.tokens
    freed += removed.tokens
    dropped.push({ ref: removed.ref, section, reason: 'over_budget' })
  }
  return dropped
}

/**
 * Fits one context package into a token budget. Never mutates its input.
 * @param {{ systemTokens: number, questionTokens: number, inRunReserve?: number, stable?: {ref,tokens,payload}[], recalled?: {ref,tokens,payload}[], history?: {ref,tokens,payload}[] }} parts
 *   `stable`/`recalled`/`history` are given most-important FIRST: shrinking always removes from the end.
 * @param {typeof DEFAULT_BUDGET} [budget]
 * @returns {{ ok: true, stable, recalled, history, dropped: {ref,section,reason}[], totals: object } | { ok: false, reason: string, dropped: [], totals: object }}
 */
export function fitToBudget(parts, budget = DEFAULT_BUDGET) {
  const { systemTokens = 0, questionTokens = 0, inRunReserve = budget.inRun, stable = [], recalled = [], history = [] } = parts ?? {}
  const essential = systemTokens + questionTokens + inRunReserve

  if (essential > budget.promptMax) {
    return { ok: false, reason: 'essential_content_too_large', dropped: [], totals: { systemTokens, questionTokens, inRunReserve, stableTokens: 0, recalledTokens: 0, historyTokens: 0, total: essential } }
  }

  const stableFit = capSection(stable, budget.stable, 'stable')
  const recalledFit = capSection(recalled, budget.recalled, 'recalled')
  const historyFit = capSection(history, budget.history, 'history')
  const dropped = [...stableFit.dropped, ...recalledFit.dropped, ...historyFit.dropped]

  const totalOf = () => essential + stableFit.tokens + recalledFit.tokens + historyFit.tokens
  for (const [section, fit] of [['recalled', recalledFit], ['history', historyFit], ['stable', stableFit]]) {
    const over = totalOf() - budget.promptMax
    if (over <= 0) break
    dropped.push(...shrinkFurther(fit, section, over))
  }

  const total = totalOf()
  const totals = { systemTokens, questionTokens, inRunReserve, stableTokens: stableFit.tokens, recalledTokens: recalledFit.tokens, historyTokens: historyFit.tokens, total }
  if (total > budget.promptMax) return { ok: false, reason: 'still_over_budget', dropped, totals }
  return { ok: true, stable: stableFit.kept, recalled: recalledFit.kept, history: historyFit.kept, dropped, totals }
}
