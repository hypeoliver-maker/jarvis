// The manifest (Phase 3.4, HANDOFF/05 "Assembly and budgets"): what one assemble() call actually did, as an audit trail. It carries
// REFS and REASONS only, never the text of a recalled or standing item - it is meant to be cheap to log or inspect without repeating
// the privacy questions memory.js already answered once. Two things it exists to make checkable later: whether the same stable prefix
// was sent again (Ollama's prefix cache rewards exactly that), and whether anything local-only-restricted ended up in a package that
// might later be handed to a cloud provider by mistake.

const refOf = (chunk) => chunk.ref

/**
 * @param {{ locality: 'local'|'cloud', stable: object[], recalled: object[], history: object[], dropped: {ref,section,reason}[],
 *   excluded: { item: { id: string }, reason: string }[], totals: object, toolNames?: string[] }} parts
 * @returns {{ refs: string[], drops: { ref: string, reason: string, stage: 'filter'|'budget', section?: string }[], totals: object,
 *   stablePrefixKey: string, taint: { localOnly: boolean }, locality: string }}
 */
export function buildManifest({ locality, stable = [], recalled = [], history = [], dropped = [], excluded = [], totals, toolNames = [] }) {
  const refs = [...stable, ...recalled, ...history].map(refOf)
  const drops = [
    ...excluded.map((e) => ({ ref: e.item?.id ?? e.ref, reason: e.reason, stage: 'filter' })),
    ...dropped.map((d) => ({ ref: d.ref, reason: d.reason, stage: 'budget', section: d.section })),
  ]
  const localOnly = [...stable, ...recalled].some((c) => c.egress === 'local-only')
  const stablePrefixKey = JSON.stringify({ tools: [...toolNames].sort(), stable: stable.map(refOf) })
  return { refs, drops, totals, stablePrefixKey, taint: { localOnly }, locality }
}
