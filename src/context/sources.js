// The ContextSource port (Phase 3.4, HANDOFF/05: "`context` defines a `ContextSource` port that memory satisfies structurally").
// Nothing under src/context/ imports src/memory/ to get this shape - memory and context import only themselves and nothing from each
// other (a locked decision, HANDOFF/05 "Modules"). A caller (a test, or the future src/assistant/, 3.6) hands in ANY object shaped
// like this; src/memory/service.js's `source` happens to be one such object, but this file has never heard of it.
//
// Deliberately minimal and RAW: no scoring, no ranking, no policy. `items`/`namespaces` return whatever the underlying store holds for
// one environment - environment/namespace/trust/egress filtering (policy.js) and ranking (retrieve.js) are the context engine's OWN
// job, applied to what a ContextSource hands back, never the source's job. This is why the port is smaller than memory's own
// `{ search, standing }` convenience: that convenience already filters and scores for memory's OWN purposes (a model calling
// memory.search directly), which is a different, coarser default than the hybrid retriever section 3.4 builds.

/**
 * A ContextSource is already pinned to one environment (decision D8, the same as memory's own `source` and `tools`), so neither
 * method takes an `env` argument - there is nowhere in this shape for a model, or a bug, to name the other one.
 * @typedef {Object} ContextSource
 * @property {(query?: { namespace?: string, status?: string }) => object[]} items  item snapshots for the pinned environment
 * @property {() => object[]} namespaces  every namespace record for the pinned environment
 */

/** Throws TypeError when `source` does not have both ContextSource methods. Mirrors src/kernel/model.js's assertProvider() style: a
 * clear failure at the boundary, rather than a confusing crash three calls deeper into retrieve.js or assemble.js. */
export function assertContextSource(source) {
  if (!source || typeof source !== 'object') throw new TypeError('a ContextSource must be an object')
  if (typeof source.items !== 'function') throw new TypeError('a ContextSource needs an items() function')
  if (typeof source.namespaces !== 'function') throw new TypeError('a ContextSource needs a namespaces() function')
}
