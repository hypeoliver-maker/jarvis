import { LIMITS, MemoryError, parseRef, refOf } from './schema.js'

// The memory operations a model may request (Phase 3.2, HANDOFF/05): one tool per capability, each with exactly one authority level,
// shaped to match src/kernel/registry.js's ToolDefinition (platform, capability, authority, params, run, scope?) so a later phase (3.5)
// can register these definitions unchanged. Nothing here imports the kernel: these are plain data and functions until that phase wires
// them in, and none of it is wired into the app yet.
//
// The authority boundary that matters most: `memory.search` only ever reads. `memory.remember`, `memory.update` and `memory.forget` are
// ALL authority 'ask', and their run() NEVER writes an item directly - each only ever raises a proposal (state.js's proposal.create), so
// the words of a model's request become a trusted memory only once the user answers it (service.js's admin.acceptProposal). That is true
// no matter what a future kernel permission might grant the call: the handler itself has no code path to a direct write.
//
// `env` is fixed when these are built, never a model-supplied argument: a run is pinned to one environment (decision D8), and nothing a
// model puts in its arguments (an "env" field, say) is ever read - there is simply no such property in any of these schemas.

const NAMESPACE = { type: 'string', minLength: 1, maxLength: 40 }
const REF = { type: 'string', minLength: 3, maxLength: 60 }
const TEXT = { type: 'string', minLength: 1, maxLength: LIMITS.textMax }
const KIND = { type: 'string', enum: ['fact', 'preference', 'decision', 'note'] }

const refusal = (message) => ({ text: message })

/** Every namespace of `env` whose policy is "never" injected: memory.search must exclude their items even on an exact text match. */
function hiddenNamespaces(store, env) {
  return new Set(
    store
      .namespaces(env)
      .filter((n) => n.inject === 'never')
      .map((n) => n.id),
  )
}

function scoreOf(item, words) {
  const haystack = `${item.text} ${item.tags.join(' ')}`.toLowerCase()
  let hits = 0
  for (const word of words) if (haystack.includes(word)) hits++
  return hits
}

/**
 * The default retriever behind memory.search - and, unless a phase 3.4 context-engine retriever is injected instead, behind
 * service.js's read-only `source.search` too. Simple and deterministic on purpose: whole-word, case-insensitive matching over an active
 * item's text and tags, pinned items breaking a tie, most-recently-updated first. Never returns an item from a never-inject namespace.
 * @returns {(query: string, opts?: { namespace?: string, limit?: number }) => object[]}
 */
export function defaultSearch(store, env) {
  return function search(query, opts = {}) {
    const words = String(query ?? '')
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (!words.length) return []
    const hidden = hiddenNamespaces(store, env)
    const limit = Math.max(1, Math.min(Number(opts.limit) || LIMITS.searchMax, LIMITS.searchMax))
    return store
      .items({ env, namespace: opts.namespace, status: 'active' })
      .filter((item) => !hidden.has(item.namespace))
      .map((item) => ({ item, score: scoreOf(item, words) }))
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.item.pinned) - Number(a.item.pinned) || b.item.updatedAt - a.item.updatedAt)
      .slice(0, limit)
      .map((hit) => hit.item)
  }
}

/**
 * @param {{ store: object, env: string, onProposal?: (proposal: object) => void, search?: (query: string, opts?: object) => object[] }} deps
 *   `onProposal`, if given, is called once for every proposal a call to `remember`/`update`/`forget` succeeds in creating - service.js's
 *   `watch()` is built on this. `search` overrides the default retriever (the seam phase 3.4's context engine will use).
 * @returns {object[]} tool definitions, one per memory capability
 */
export function createMemoryTools({ store, env, onProposal, search }) {
  const retrieve = search ?? defaultSearch(store, env)

  function notify(proposalId) {
    if (!onProposal) return
    const proposal = store.proposals({ env }).find((p) => p.id === proposalId)
    if (proposal) onProposal(proposal)
  }

  /** Always raises a proposal, never writes anything else. A refused request comes back as `{ refused: message }`, not a throw, so a
   * caller can turn it into a plain answer for the model; anything that is not a MemoryError still propagates as a real failure. */
  async function propose(kind, payload, ctx) {
    const runId = ctx?.runId ?? 'memory-tool'
    try {
      const result = await store.commit({
        op: 'proposal.create',
        actor: { type: 'call', runId, ...(ctx?.callId && { callId: ctx.callId }) },
        env,
        kind,
        payload,
        source: { type: 'model_proposal', runId, ...(ctx?.callId && { callId: ctx.callId }) },
      })
      notify(result.id)
      return result
    } catch (e) {
      if (e instanceof MemoryError) return { refused: e.message }
      throw e
    }
  }

  return [
    {
      platform: 'memory',
      capability: 'search',
      authority: 'read',
      description: 'Search what has been remembered. Never returns anything from a namespace marked never-inject.',
      params: { type: 'object', properties: { query: TEXT, namespace: NAMESPACE, limit: { type: 'integer', minimum: 1, maximum: LIMITS.searchMax } }, required: ['query'] },
      run: (args) => {
        const hits = retrieve(args.query, { namespace: args.namespace, limit: args.limit })
        return { text: hits.length ? hits.map((h) => `${refOf(h.id, h.rev)}: ${h.text}`).join('\n') : 'Nothing found.', data: hits }
      },
    },
    {
      platform: 'memory',
      capability: 'remember',
      authority: 'ask',
      description: 'Propose one new fact, preference, decision or note to remember. The user decides whether to keep it.',
      params: { type: 'object', properties: { namespace: NAMESPACE, kind: KIND, text: TEXT }, required: ['namespace', 'kind', 'text'] },
      scope: (args) => ({ namespace: args.namespace, kind: args.kind }),
      run: async (args, ctx) => {
        const outcome = await propose('remember', { namespace: args.namespace, kind: args.kind, text: args.text }, ctx)
        return outcome.refused ? refusal(outcome.refused) : `Proposed: "${args.text}". Waiting for the user to accept it.`
      },
    },
    {
      platform: 'memory',
      capability: 'update',
      authority: 'ask',
      description: 'Propose new words for an item the user already has, citing the id@revision it was last seen at.',
      params: { type: 'object', properties: { namespace: NAMESPACE, ref: REF, text: TEXT }, required: ['namespace', 'ref', 'text'] },
      scope: (args) => {
        const parsed = parseRef(args.ref)
        return { namespace: args.namespace, ...(parsed && { id: parsed.id }) }
      },
      run: async (args, ctx) => {
        const parsed = parseRef(args.ref)
        if (!parsed) return refusal('That reference is not valid. Use the id@revision you were given.')
        const outcome = await propose('update', { namespace: args.namespace, id: parsed.id, rev: parsed.rev, text: args.text }, ctx)
        return outcome.refused ? refusal(outcome.refused) : `Proposed a change to ${args.ref}. Waiting for the user to accept it.`
      },
    },
    {
      platform: 'memory',
      capability: 'forget',
      authority: 'ask',
      description: 'Propose forgetting one item the user already has, citing the id@revision it was last seen at.',
      params: { type: 'object', properties: { namespace: NAMESPACE, ref: REF }, required: ['namespace', 'ref'] },
      scope: (args) => {
        const parsed = parseRef(args.ref)
        return { namespace: args.namespace, ...(parsed && { id: parsed.id }) }
      },
      run: async (args, ctx) => {
        const parsed = parseRef(args.ref)
        if (!parsed) return refusal('That reference is not valid. Use the id@revision you were given.')
        const outcome = await propose('forget', { namespace: args.namespace, id: parsed.id, rev: parsed.rev }, ctx)
        return outcome.refused ? refusal(outcome.refused) : `Proposed forgetting ${args.ref}. Waiting for the user to accept it.`
      },
    },
  ]
}
