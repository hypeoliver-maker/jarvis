// Text primitives for the hybrid retriever (Phase 3.4, HANDOFF/05 "Retrieval"): a canonical fold for diacritics, word tokenization,
// character trigrams (so a Danish compound - "sygehusvæsenet" - is found by a query for one of its parts, "sygehus"), and BM25 over a
// small in-memory corpus. Everything here is pure and deterministic: no I/O, no store, no model, independently testable. No runtime
// dependency is added (the project has none): BM25 and trigram overlap are the ~20 lines each they always are.

// æ and ø have no Unicode decomposition (they are letters in their own right, not a mark on a base letter), so they need an explicit
// fold; å and every other accented Latin letter (é, ñ, ü, ...) decompose under NFD into a base letter plus a combining mark, which the
// second step below strips uniformly. Danish only needs the first two added by name.
const LIGATURE_FOLD = { æ: 'ae', ø: 'oe' }
const COMBINING_MARKS = /[̀-ͯ]/g
const WORD = /[\p{L}\p{N}]+/gu

/** Lower-cases and folds diacritics to a plain-letter form, so "CAFÉ", "café" and "cafe" - or "Ærø" and "aeroe" - compare equal. */
export function foldText(text) {
  const lower = String(text ?? '').toLowerCase()
  const unligated = lower.replace(/[æø]/g, (ch) => LIGATURE_FOLD[ch])
  return unligated.normalize('NFD').replace(COMBINING_MARKS, '')
}

/** Folded word tokens: runs of letters/digits, Unicode-aware, everything else is a separator. */
export function tokenize(text) {
  if (text === undefined || text === null) return []
  return foldText(text).match(WORD) ?? []
}

/** The overlapping 3-character windows of one folded word, padded with a single leading/trailing space so even a 1-2 letter word
 * yields at least one gram and a match cannot silently cross a word boundary. */
function wordTrigrams(word) {
  const padded = ` ${word} `
  const grams = []
  for (let i = 0; i <= padded.length - 3; i++) grams.push(padded.slice(i, i + 3))
  return grams
}

/** Every trigram of every word in `text`, as one set (so "sygehus" and "sygehusvæsenet" share most of the shorter word's grams). */
export function trigramsOf(text) {
  const grams = new Set()
  for (const word of tokenize(text)) for (const g of wordTrigrams(word)) grams.add(g)
  return grams
}

// A short list per language (HANDOFF/05: "stopword lists are optional language data, en and da first"): common function words that
// would otherwise dominate a keyword count without saying anything about relevance. Kept small and hand-written on purpose - no
// dependency, and a v1 retriever is meant to be inspectable, not exhaustive.
const EN = ['a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'has', 'have', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'were', 'will', 'with']
const DA = ['af', 'alle', 'and', 'at', 'de', 'den', 'der', 'det', 'du', 'en', 'er', 'et', 'for', 'fra', 'har', 'hun', 'i', 'ikke', 'jeg', 'men', 'med', 'og', 'om', 'på', 'som', 'til', 'var', 'vi']
export const STOPWORDS = new Set([...EN, ...DA.map(foldText)])

// ------------------------------------------------------------------------------------------------------------------ BM25
const K1 = 1.2 // term-frequency saturation: standard default (Robertson/Sparck Jones; unchanged in most implementations)
const B = 0.75 // document-length normalization: standard default

/**
 * BM25 relevance of each document in `corpus` against `queryTokens`. Stopwords are excluded from the query's effective terms (they
 * would otherwise carry a large IDF for saying nothing); a document is never penalized for containing one.
 * @param {{ id: string, tokens: string[] }[]} corpus  already-tokenized documents (tokenize() the text+tags before calling)
 * @param {string[]} queryTokens  already-tokenized query (tokenize() it first)
 * @param {{ k1?: number, b?: number, stopwords?: Set<string> }} [opts]
 * @returns {Map<string, number>} document id -> score; documents that share no term with the query are simply absent
 */
export function bm25Scores(corpus, queryTokens, { k1 = K1, b = B, stopwords = STOPWORDS } = {}) {
  const scores = new Map()
  if (!Array.isArray(corpus) || !corpus.length || !Array.isArray(queryTokens) || !queryTokens.length) return scores
  const terms = [...new Set(queryTokens.filter((t) => !stopwords.has(t)))]
  if (!terms.length) return scores

  const N = corpus.length
  const avgdl = corpus.reduce((sum, d) => sum + d.tokens.length, 0) / N
  const df = new Map() // term -> number of documents containing it
  const tf = corpus.map((d) => {
    const counts = new Map()
    for (const t of d.tokens) counts.set(t, (counts.get(t) ?? 0) + 1)
    for (const t of terms) if (counts.has(t)) df.set(t, (df.get(t) ?? 0) + 1)
    return counts
  })
  const idf = new Map(terms.map((t) => [t, Math.log((N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5) + 1)]))

  corpus.forEach((doc, i) => {
    let score = 0
    const len = doc.tokens.length
    for (const t of terms) {
      const freq = tf[i].get(t) ?? 0
      if (!freq) continue
      score += idf.get(t) * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (len / avgdl))))
    }
    if (score > 0) scores.set(doc.id, score)
  })
  return scores
}

