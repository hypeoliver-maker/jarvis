import { defaultSearch, createMemoryTools } from './tools.js'

// The composition root of the memory engine (Phase 3.2, HANDOFF/05): wraps one already-open store, pinned to one environment (decision
// D8 - a whole service instance is pinned, so there is no code path inside it that could mix `real` and `dummy`), into three
// least-privilege handles plus one subscription point:
//   admin   the USER's own handle: writes directly (trust "user"), answers proposals, configures namespaces, runs housekeeping, and
//           reads everything. Nothing here ever hands `admin` to a tool or a model.
//   tools   what a model may request: the four definitions from tools.js, wired to this store and this environment. `memory.search`
//           only reads; `memory.remember/update/forget` only ever raise a proposal - never a direct write - however a future kernel
//           permission judges the call, because the handler itself has no other code path.
//   source  read-only, for the context assembler (phase 3.4): no write method exists on this object at all. Besides the search/standing
//           convenience it was built with in 3.2, it also exposes items()/namespaces() - raw, filtered-to-this-env reads with no
//           scoring applied - so it structurally satisfies src/context/sources.js's ContextSource port (env/namespace/trust/egress
//           filtering and ranking are the context engine's OWN job, over the raw records; src/context/ never imports this file, or
//           anything else under src/memory/, to get them - a caller passes `source` in by injection, the same seam memory.search's own
//           retriever already uses).
//   watch   subscribes to every proposal a tool call raises (what a future approval UI shows the user). Returns an unsubscribe function.
//           A subscriber that throws is isolated: it never breaks the proposal it was told about.

/**
 * @param {{ store: object, env: string }} deps
 * @returns {{ admin: object, tools: object[], source: object, watch: (fn: (proposal: object) => void) => () => void }}
 */
export function createMemory({ store, env }) {
  const watchers = new Set()
  function publish(proposal) {
    for (const fn of watchers) {
      try {
        fn(proposal)
      } catch {
        // a broken subscriber must never undo, or even taint, the proposal it was told about
      }
    }
  }
  function watch(fn) {
    watchers.add(fn)
    return () => watchers.delete(fn)
  }

  const retrieve = defaultSearch(store, env)
  const tools = createMemoryTools({ store, env, onProposal: publish, search: retrieve })

  const source = Object.freeze({
    search: (query, opts) => retrieve(query, opts),
    standing: () =>
      store
        .namespaces(env)
        .filter((n) => n.inject === 'standing')
        .flatMap((n) => store.items({ env, namespace: n.id, status: 'active' })),
    items: (query = {}) => store.items({ env, ...query }),
    namespaces: () => store.namespaces(env),
  })

  const write = (op, extra) => store.commit({ op, actor: { type: 'user' }, env, ...extra })

  const admin = Object.freeze({
    remember: ({ namespace, kind, text, tags, pinned, validUntil }) => write('item.create', { namespace, kind, text, tags, pinned, validUntil, trust: 'user', source: { type: 'user_command' } }),
    update: ({ id, rev, patch }) => write('item.update', { id, expectedRev: rev, patch }),
    forget: ({ id, rev }) => write('item.delete', { id, expectedRev: rev }),
    undelete: ({ id, rev }) => write('item.undelete', { id, expectedRev: rev }),
    purge: ({ id }) => write('item.purge', { id }),
    setNamespace: ({ id, label, egress, inject, assistantWritable }) => store.commit({ op: 'ns.set', actor: { type: 'user' }, spec: { env, id, label, egress, inject, assistantWritable } }),
    wipeEnvironment: ({ confirm }) => write('env.wipe', { confirm }),
    acceptProposal: ({ id, editedText }) => write('proposal.accept', { id, editedText }),
    rejectProposal: ({ id }) => write('proposal.reject', { id }),
    sweep: () => store.sweep(),
    items: (query = {}) => store.items({ env, ...query }),
    item: (id) => store.item(env, id),
    namespaces: () => store.namespaces(env),
    proposals: (query = {}) => store.proposals({ env, ...query }),
    history: (id) => store.history(env, id),
    integrity: () => store.integrity(),
  })

  return Object.freeze({ admin, tools, source, watch })
}
