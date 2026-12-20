// What may enter a context package at all - decided BEFORE anything is ranked (Phase 3.4, HANDOFF/05 "Filtering" + "Security and data
// boundaries"). None of this takes a "the model asked for it anyway" override: there is no such parameter, so there is no code path
// that could honor one. A model's request to include something never overrides environment, trust or egress.
//
// Trust "external" is excluded outright (write-path 4 of the Phase 3 design: import, never auto-injected). A namespace policy of
// "never" excludes its items regardless of anything else. A namespace of "local-only" egress excludes its items from a context bound
// for a cloud provider - never the reverse: a cloud-ok namespace is fine on a local run too.

const EXCLUDED_TRUST = new Set(['external'])

/**
 * @param {object} item  a memory item snapshot (env, namespace, status, trust, validUntil, ...)
 * @param {Map<string, object>} namespaces  namespace id -> its record (egress, inject), for the item's OWN environment
 * @param {{ locality: 'local'|'cloud', now: number, env?: string }} ctx
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function isEligible(item, namespaces, { locality, now, env } = {}) {
  if (env !== undefined && item.env !== env) return { ok: false, reason: 'wrong_environment' }
  if (item.status !== 'active') return { ok: false, reason: 'status_inactive' }
  if (EXCLUDED_TRUST.has(item.trust)) return { ok: false, reason: 'trust_external' }
  if (item.validUntil !== null && item.validUntil !== undefined && now >= item.validUntil) return { ok: false, reason: 'expired' }
  const namespace = namespaces.get(item.namespace)
  if (!namespace) return { ok: false, reason: 'unknown_namespace' }
  if (namespace.inject === 'never') return { ok: false, reason: 'namespace_never' }
  if (locality === 'cloud' && namespace.egress !== 'cloud-ok') return { ok: false, reason: 'egress_local_only' }
  return { ok: true }
}

/**
 * `items` split into what may be ranked/included and what was dropped, each with its reason - the raw material for the manifest's
 * "drops with reasons" (HANDOFF/05, "Assembly and budgets").
 * @returns {{ eligible: object[], excluded: { item: object, reason: string }[] }}
 */
export function eligibleItems(items, namespaces, ctx) {
  const eligible = []
  const excluded = []
  for (const item of items ?? []) {
    const verdict = isEligible(item, namespaces, ctx)
    if (verdict.ok) eligible.push(item)
    else excluded.push({ item, reason: verdict.reason })
  }
  return { eligible, excluded }
}
