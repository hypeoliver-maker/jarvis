import { describe, expect, it } from 'vitest'
import { bm25Scores, foldText, STOPWORDS, tokenize, trigramsOf } from './text.js'

// The text primitives the hybrid retriever (retrieve.js) is built on: a canonical fold for diacritics, word tokenization, character
// trigrams (for Danish compounds a word-level match misses), and BM25 over a small in-memory corpus. Pure, deterministic, no I/O -
// independently testable without a store, a model, or even the rest of src/context/.

describe('foldText: a canonical fold for diacritics, so a query need not match the exact accents stored', () => {
  it('lower-cases and strips ordinary accents (NFD + combining-mark removal)', () => {
    expect(foldText('CAFÉ')).toBe('cafe')
    expect(foldText('naïve')).toBe('naive')
  })

  it('folds the Danish letters æ, ø and å (which have no Unicode decomposition to strip)', () => {
    expect(foldText('Ærø')).toBe('aeroe')
    expect(foldText('på')).toBe('pa')
    expect(foldText('sønderjylland')).toBe('soenderjylland')
  })

  it('is idempotent and stable for plain ASCII', () => {
    expect(foldText('Hello World 123')).toBe('hello world 123')
  })
})

describe('tokenize: folded word tokens', () => {
  it('splits on non-letter/digit runs and folds each token', () => {
    expect(tokenize('Grøn te, altid!')).toEqual(['groen', 'te', 'altid'])
  })

  it('returns an empty array for text with no words', () => {
    expect(tokenize('...   !!!')).toEqual([])
  })

  it('handles undefined/null input without throwing', () => {
    expect(tokenize(undefined)).toEqual([])
    expect(tokenize(null)).toEqual([])
  })
})

describe('trigramsOf: overlapping 3-character windows, padded per word', () => {
  it('a word is covered by its own trigrams', () => {
    const grams = trigramsOf('sygehus')
    expect(grams.has(' sy')).toBe(true)
    expect(grams.has('yge')).toBe(true)
    expect(grams.has('hus')).toBe(true)
    expect(grams.has('us ')).toBe(true)
  })

  it('a short compound shares most of its trigrams with a longer compound that contains it (the Danish-compound case)', () => {
    const short = trigramsOf('sygehus') // hospital
    const long = trigramsOf('sygehusvæsenet') // the hospital system
    const shared = [...short].filter((g) => long.has(g))
    expect(shared.length / short.size).toBeGreaterThan(0.6)
  })

  it('unrelated words share few or no trigrams', () => {
    const a = trigramsOf('kaffe')
    const b = trigramsOf('cykel')
    const shared = [...a].filter((g) => b.has(g))
    expect(shared.length).toBe(0)
  })

  it('folds before trigramming, so an accented and an unaccented spelling produce the same grams', () => {
    expect(trigramsOf('kærlighed')).toEqual(trigramsOf('kaerlighed'))
  })
})

describe('STOPWORDS: small English + Danish lists', () => {
  it('contains common function words of both languages', () => {
    for (const w of ['the', 'is', 'and']) expect(STOPWORDS.has(w)).toBe(true)
    for (const w of ['og', 'er', 'det', 'som']) expect(STOPWORDS.has(w)).toBe(true)
  })

  it('does not contain ordinary content words', () => {
    for (const w of ['crypto', 'kaffe', 'portfolio']) expect(STOPWORDS.has(w)).toBe(false)
  })
})

describe('bm25Scores: standard BM25 over a small tokenized corpus', () => {
  const corpus = [
    { id: 'a', tokens: tokenize('The user drinks green tea every morning') },
    { id: 'b', tokens: tokenize('The user drives a blue car to work') },
    { id: 'c', tokens: tokenize('Green tea and black tea are both teas') },
  ]

  it('scores a document containing the query term higher than one that does not', () => {
    const scores = bm25Scores(corpus, tokenize('tea'))
    expect(scores.get('a')).toBeGreaterThan(0)
    expect(scores.get('c')).toBeGreaterThan(0)
    expect(scores.get('b') ?? 0).toBe(0)
  })

  it('a document mentioning the term more often scores at least as high (term-frequency saturation, not a strict requirement)', () => {
    const scores = bm25Scores(corpus, tokenize('tea'))
    expect(scores.get('c')).toBeGreaterThanOrEqual(scores.get('a'))
  })

  it('a rarer term (appearing in fewer documents) scores its matching documents higher than a common one would, all else equal', () => {
    const rare = bm25Scores(corpus, tokenize('blue'))
    const common = bm25Scores(corpus, tokenize('the'))
    expect(rare.get('b')).toBeGreaterThan(common.get('b') ?? 0)
  })

  it('an empty corpus or an empty query yields no scores, never a throw', () => {
    expect(bm25Scores([], tokenize('tea')).size).toBe(0)
    expect(bm25Scores(corpus, []).size).toBe(0)
  })

  it('is deterministic: the same corpus and query always score the same', () => {
    const q = tokenize('green tea')
    expect(bm25Scores(corpus, q)).toEqual(bm25Scores(corpus, q))
  })
})
