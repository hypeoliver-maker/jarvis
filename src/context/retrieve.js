import { eligibleItems } from './policy.js'
import { bm25Scores, tokenize, trigramsOf } from './text.js'

// The hybrid retriever (Phase 3.4, HANDOFF/05 "Retrieval"): keyword/BM25 plus character-trigram overlap, over items a ContextSource
// hands back raw. Eligibility (policy.js: environment, namespace policy, trust, egress, expiry) is applied to the WHOLE candidate list
// BEFORE anything is scored - an ineligible item is never a candidate, whatever score it would otherwise have earned, and there is no
// parameter anywhere in this file for a model's own request to change that.
//
// RELEVANCE is bm25Norm + trigramOverlap * weight, and the threshold is checked against relevance ALONE. Pin and recency are added
// only afterwards, purely to ORDER the items that already cleared the bar - so a pinned item can never make an otherwise irrelevant
// memory appear "just because it exists" (the design's own goal: give the model the most useful permitted information, not the most
// memories). "Standing" context (preferences/decisions the user always wants available) skips ranking entirely: it has no query to
// rank against, and is included because the user configured its namespace that way, not because it lexically matched anything.

const RELEVANCE_THRESHOLD = 0.15
const WEIGHT_TRIGRAM = 0.5
const BM25_SATURATION = 1.5 // keeps bm25Norm in [0,1): raw/(raw+k), a simple, deterministic, per-item normalization
const PIN_BOOST = 0.15
const RECENCY_BONUS_MAX = 0.1
const RECENCY_HALF_LIFE_DAYS = 30
const RECENCY_KINDS = new Set(['fact', 'note']) // preferences and decisions are not "fresher" for being recently touched
const DEFAULT_LIMIT = 6 // "at most six recalled memory items in a normal context package"
const DAY_MS = 86_400_000

const searchText = (item) => `${item.text} ${(item.tags ?? []).join(' ')}`

function trigramOverlap(item, queryTrigrams) {
  if (!queryTrigrams.size) return 0
  const itemGrams = trigramsOf(searchText(item))
  let shared = 0
  for (const g of queryTrigrams) if (itemGrams.has(g)) shared++
  return shared / queryTrigrams.size
}

function recencyBonus(item, now) {
  if (!RECENCY_KINDS.has(item.kind)) return 0
  const ageDays = Math.max(0, (now - item.updatedAt) / DAY_MS)
  return RECENCY_BONUS_MAX * Math.exp(-ageDays / RECENCY_HALF_LIFE_DAYS)
}

const namespaceMapOf = (source) => new Map(source.namespaces().map((n) => [n.id, n]))

/** Every eligible item, ranked against `query`: relevance decides who clears the threshold, pin/recency only break ties among them. */
function rankByQuery(items, query, now) {
  const queryTokens = tokenize(query)
  if (!queryTokens.length) return []
  const corpus = items.map((item) => ({ id: item.id, tokens: tokenize(searchText(item)) }))
  const bm25 = bm25Scores(corpus, queryTokens)
  const queryTrigrams = trigramsOf(query)
  return items
    .map((item) => {
      const raw = bm25.get(item.id) ?? 0
      const relevance = raw / (raw + BM25_SATURATION) + trigramOverlap(item, queryTrigrams) * WEIGHT_TRIGRAM
      const tieBreak = (item.pinned ? PIN_BOOST : 0) + recencyBonus(item, now)
      return { item, relevance, tieBreak }
    })
    .filter((s) => s.relevance >= RELEVANCE_THRESHOLD)
    .sort((a, b) => b.relevance + b.tieBreak - (a.relevance + a.tieBreak))
    .map((s) => s.item)
}

/**
 * The recalled-memory section: items matching `query`, eligible, ranked, at most `limit`.
 * @param {{ source: import('./sources.js').ContextSource, query: string, now: number, locality: 'local'|'cloud', namespace?: string,
 *   excludeIds?: Set<string>, limit?: number }} args
 * @returns {{ hits: object[], excluded: { item: object, reason: string }[] }}
 */
export function retrieveMemories({ source, query, now, locality, namespace, excludeIds, limit = DEFAULT_LIMIT }) {
  const candidates = source.items({ namespace, status: 'active' }).filter((item) => !excludeIds?.has(item.id))
  const { eligible, excluded } = eligibleItems(candidates, namespaceMapOf(source), { locality, now })
  return { hits: rankByQuery(eligible, query, now).slice(0, Math.max(0, limit)), excluded }
}

/**
 * The standing-context section: active items from every namespace the user marked inject:"standing" (preferences, decisions, ...),
 * eligible under the same rules as recall, ordered by pin then recency only (there is no query to rank against), bounded.
 * @param {{ source: import('./sources.js').ContextSource, now: number, locality: 'local'|'cloud', excludeIds?: Set<string>, limit?: number }} args
 * @returns {{ items: object[], excluded: { item: object, reason: string }[] }}
 */
export function standingContext({ source, now, locality, excludeIds, limit = DEFAULT_LIMIT * 2 }) {
  const namespaces = namespaceMapOf(source)
  const standingIds = [...namespaces.values()].filter((n) => n.inject === 'standing').map((n) => n.id)
  const candidates = standingIds.flatMap((id) => source.items({ namespace: id, status: 'active' })).filter((item) => !excludeIds?.has(item.id))
  const { eligible, excluded } = eligibleItems(candidates, namespaces, { locality, now })
  const ordered = [...eligible].sort((a, b) => Number(b.pinned) - Number(a.pinned) || recencyBonus(b, now) - recencyBonus(a, now))
  return { items: ordered.slice(0, Math.max(0, limit)), excluded }
}
