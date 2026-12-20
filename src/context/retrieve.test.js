import { describe, expect, it } from 'vitest'
import { retrieveMemories, standingContext } from './retrieve.js'

// The hybrid retriever (Phase 3.4, HANDOFF/05 "Retrieval"): keyword/BM25 plus character-trigram matching, over items a ContextSource
// hands back RAW (unfiltered, unscored). Eligibility (env/namespace/trust/egress/expiry - policy.js) is applied BEFORE ranking, never
// after: an ineligible item is never a candidate, whatever its score would have been. Deterministic and explainable: the same corpus
// and query always rank the same way, with no model involved.

const T0 = 1_000_000
const DAY = 86_400_000

const ns = (id, over = {}) => ({ env: 'real', id, label: id, egress: 'local-only', inject: 'retrieved', assistantWritable: false, ...over })
const item = (id, text, over = {}) => ({ id, env: 'real', namespace: 'general', kind: 'fact', text, tags: [], status: 'active', rev: 1, trust: 'user', pinned: false, validUntil: null, createdAt: T0, updatedAt: T0, ...over })

function fakeSource(items, namespaces) {
  const nsMap = new Map(namespaces.map((n) => [n.id, n]))
  return {
    items: (query = {}) => items.filter((i) => (query.namespace === undefined || i.namespace === query.namespace) && (query.status === undefined || i.status === query.status)),
    namespaces: () => [...nsMap.values()],
  }
}

describe('retrieveMemories: relevant vs. irrelevant, deterministic, thresholded', () => {
  const source = fakeSource(
    [
      item('m-tea', 'The user drinks green tea every morning.'),
      item('m-car', 'The user drives a blue car to work.'),
      item('m-teas', 'Green tea and black tea are the user\'s favourite teas.'),
    ],
    [ns('general')],
  )

  it('finds items that match the query and leaves out ones that do not', () => {
    const { hits } = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' })
    expect(hits.map((h) => h.id).sort()).toEqual(['m-tea', 'm-teas'])
  })

  it('ranks the item with more/stronger matches of the query higher', () => {
    const { hits } = retrieveMemories({ source, query: 'green tea', now: T0, locality: 'local' })
    expect(hits[0].id).toBe('m-teas') // mentions "tea" three times and "green" once
  })

  it('a query matching nothing returns no hits, not an error', () => {
    expect(retrieveMemories({ source, query: 'bicycle', now: T0, locality: 'local' }).hits).toEqual([])
  })

  it('an empty or missing query returns no hits', () => {
    expect(retrieveMemories({ source, query: '', now: T0, locality: 'local' }).hits).toEqual([])
    expect(retrieveMemories({ source, query: undefined, now: T0, locality: 'local' }).hits).toEqual([])
  })

  it('is deterministic: identical inputs rank identically every time', () => {
    const a = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' })
    const b = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' })
    expect(a).toEqual(b)
  })

  it('applies a relevance threshold: a very weak, incidental overlap is not included just to fill a slot', () => {
    const weak = fakeSource([item('m-1', 'A short unrelated note about something else entirely.')], [ns('general')])
    expect(retrieveMemories({ source: weak, query: 'tea', now: T0, locality: 'local' }).hits).toEqual([])
  })

  it('never returns more than the configured limit (default 6)', () => {
    const many = fakeSource(Array.from({ length: 10 }, (_, i) => item(`m-${i}`, 'coffee coffee coffee coffee')), [ns('general')])
    expect(retrieveMemories({ source: many, query: 'coffee', now: T0, locality: 'local' }).hits.length).toBeLessThanOrEqual(6)
  })
})

describe('retrieveMemories: the hybrid combination - each component can carry a match on its own', () => {
  it('a character-trigram match finds a compound word containing the query as a part, even with zero keyword/BM25 overlap', () => {
    // "sygehus" (hospital) never appears as its own TOKEN in "sygehusvæsenet" (the hospital system): BM25 alone would score this zero.
    const source = fakeSource([item('m-1', 'Regler for sygehusvæsenet er ændret i år.'), item('m-2', 'Cyklen skal på værksted i morgen.')], [ns('general')])
    const { hits } = retrieveMemories({ source, query: 'sygehus', now: T0, locality: 'local' })
    expect(hits.map((h) => h.id)).toEqual(['m-1'])
  })

  it('a keyword/BM25 match finds an exact word without needing trigram help', () => {
    const source = fakeSource([item('m-1', 'The portfolio rebalanced itself automatically today.')], [ns('general')])
    expect(retrieveMemories({ source, query: 'rebalanced', now: T0, locality: 'local' }).hits.map((h) => h.id)).toEqual(['m-1'])
  })
})

describe('retrieveMemories: Danish-language retrieval (bilingual synthetic set)', () => {
  const source = fakeSource(
    [
      item('m-da-1', 'Brugeren foretrækker korte svar og ingen høflighedsfraser.'),
      item('m-da-2', 'Brugerens kærlighed til kaffe er velkendt på kontoret.'),
      item('m-en-1', 'The user prefers concise answers and no pleasantries.'),
      item('m-en-2', 'The user\'s love of coffee is well known at the office.'),
    ],
    [ns('general')],
  )

  it('a Danish query with correct diacritics finds the Danish item, not the unrelated English one', () => {
    const { hits } = retrieveMemories({ source, query: 'kærlighed kaffe', now: T0, locality: 'local' })
    expect(hits.map((h) => h.id)).toEqual(['m-da-2'])
  })

  it('the same query typed without diacritics (an ASCII keyboard) still finds it - the canonical fold', () => {
    const { hits } = retrieveMemories({ source, query: 'kaerlighed kaffe', now: T0, locality: 'local' })
    expect(hits.map((h) => h.id)).toEqual(['m-da-2'])
  })

  it('an English query finds the English item and not the Danish one', () => {
    const { hits } = retrieveMemories({ source, query: 'concise answers pleasantries', now: T0, locality: 'local' })
    expect(hits.map((h) => h.id)).toEqual(['m-en-1'])
  })
})

describe('retrieveMemories: eligibility is applied before ranking, never after', () => {
  it('excludes trust "external", a never-inject namespace, and an expired item, however well they would otherwise score', () => {
    const source = fakeSource(
      [
        item('m-ext', 'tea tea tea tea tea', { trust: 'external' }),
        item('m-hidden', 'tea tea tea tea tea', { namespace: 'secret' }),
        item('m-old', 'tea tea tea tea tea', { validUntil: T0 - 1 }),
        item('m-ok', 'tea tea tea tea tea'),
      ],
      [ns('general'), ns('secret', { inject: 'never' })],
    )
    const { hits } = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' })
    expect(hits.map((h) => h.id)).toEqual(['m-ok'])
  })

  it('excludes a local-only namespace\'s item when the run is cloud-bound, but includes it for a local run', () => {
    const source = fakeSource([item('m-1', 'tea tea tea tea tea')], [ns('general', { egress: 'local-only' })])
    expect(retrieveMemories({ source, query: 'tea', now: T0, locality: 'cloud' }).hits).toEqual([])
    expect(retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' }).hits.map((h) => h.id)).toEqual(['m-1'])
  })

  it('a model\'s request carries no override for any of this: the function takes no such parameter', () => {
    expect(Object.keys(retrieveMemories({ source: fakeSource([], [ns('general')]), query: 'x', now: T0, locality: 'local' }))).not.toContain('override')
  })
})

describe('retrieveMemories: pin and recency as tie-breakers, not the whole story', () => {
  it('a pinned item beats an equally-scored unpinned one', () => {
    const source = fakeSource([item('m-plain', 'tea tea tea'), item('m-pinned', 'tea tea tea', { pinned: true })], [ns('general')])
    const { hits } = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' })
    expect(hits[0].id).toBe('m-pinned')
  })

  it('a more recent fact beats an older, equally-scored one', () => {
    const source = fakeSource([item('m-old', 'tea tea tea', { updatedAt: T0 - 60 * DAY }), item('m-new', 'tea tea tea', { updatedAt: T0 })], [ns('general')])
    const { hits } = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local' })
    expect(hits[0].id).toBe('m-new')
  })
})

describe('retrieveMemories: excludeIds keeps recalled from repeating what standing context already carries', () => {
  it('an item already selected as standing is not returned again as recalled', () => {
    const source = fakeSource([item('m-1', 'tea tea tea'), item('m-2', 'tea tea tea')], [ns('general')])
    const { hits } = retrieveMemories({ source, query: 'tea', now: T0, locality: 'local', excludeIds: new Set(['m-1']) })
    expect(hits.map((h) => h.id)).toEqual(['m-2'])
  })
})

describe('standingContext: useful standing preferences/decisions, whether or not they lexically match anything', () => {
  const source = fakeSource(
    [item('m-pref', 'The user always wants brief answers.', { namespace: 'preferences', kind: 'preference' }), item('m-dec', 'Decided to track crypto separately.', { namespace: 'decisions', kind: 'decision' }), item('m-gen', 'An ordinary retrieved-namespace fact.')],
    [ns('preferences', { inject: 'standing' }), ns('decisions', { inject: 'standing' }), ns('general')],
  )

  it('includes items from every standing-inject namespace, not just the closest lexical match (there is no query at all here)', () => {
    const { items } = standingContext({ source, now: T0, locality: 'local' })
    expect(items.map((i) => i.id).sort()).toEqual(['m-dec', 'm-pref'])
  })

  it('never includes an item from a merely-"retrieved" namespace', () => {
    const { items } = standingContext({ source, now: T0, locality: 'local' })
    expect(items.map((i) => i.id)).not.toContain('m-gen')
  })

  it('applies the same eligibility rules as recall: trust, egress and expiry', () => {
    const tainted = fakeSource(
      [item('m-ext', 'x', { namespace: 'preferences', trust: 'external' }), item('m-cloud', 'y', { namespace: 'preferences' })],
      [ns('preferences', { inject: 'standing', egress: 'local-only' })],
    )
    expect(standingContext({ source: tainted, now: T0, locality: 'local' }).items.map((i) => i.id)).toEqual(['m-cloud'])
    expect(standingContext({ source: tainted, now: T0, locality: 'cloud' }).items).toEqual([])
  })

  it('is kept bounded even with many standing items', () => {
    const bigNs = ns('preferences', { inject: 'standing' })
    const many = fakeSource(Array.from({ length: 20 }, (_, i) => item(`m-${i}`, 'x', { namespace: 'preferences' })), [bigNs])
    expect(standingContext({ source: many, now: T0, locality: 'local' }).items.length).toBeLessThan(20)
  })
})
