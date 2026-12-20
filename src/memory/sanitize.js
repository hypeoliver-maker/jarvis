import { LIMITS } from './schema.js'

// Text hygiene for everything the memory engine stores or recalls. Two jobs:
//   1. cleanText(): make a piece of text safe to keep and to show a model later. Invisible and direction-changing characters are removed
//      (they can hide or reorder text so a reader and a model see different things), whitespace is collapsed, accents are composed.
//   2. credential detection: text that looks like a password, a token, a private key, a card number or a bank account number is REFUSED
//      (or, for a log, redacted): memory is for what a person wants remembered, never for what could be used to break into something.
// The detectors favour refusing: a false alarm costs the user rephrasing a sentence, a miss costs a leaked secret in a file. They know only
// public formats (documentation examples are what the tests use); nothing here holds a real credential.

// What is removed: C0/C1 controls, zero-width space, LRM/RLM, line and paragraph separators, every bidi embedding and isolate, word joiners,
// the BOM, and the Unicode "tag" characters that can smuggle invisible ASCII. ZWJ and ZWNJ (U+200C/D) stay: emoji sequences and some
// scripts need them. Built from code points on purpose: written out as raw characters (or as escapes some tools turn into raw characters)
// this line would itself hide characters from a reader, and a raw U+2028 inside a regex literal is a syntax error.
const INVISIBLE_RANGES = [[0x0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200b], [0x200e, 0x200f], [0x2028, 0x202e], [0x2060, 0x2064], [0x2066, 0x2069], [0xfeff, 0xfeff], [0xe0000, 0xe007f]]
const INVISIBLE = new RegExp(`[${INVISIBLE_RANGES.map(([from, to]) => `\\u{${from.toString(16)}}-\\u{${to.toString(16)}}`).join('')}]`, 'gu')

/**
 * @param {unknown} input
 * @param {{ max?: number }} [options] the most characters allowed after cleaning (default LIMITS.textMax)
 * @returns {{ ok: true, text: string } | { ok: false, code: 'not_text'|'empty'|'too_long'|'secret_shaped', message: string }}
 */
export function cleanText(input, { max = LIMITS.textMax } = {}) {
  if (typeof input !== 'string') return { ok: false, code: 'not_text', message: 'The text must be a string.' }
  const text = input
    .normalize('NFC')
    .replace(/[\t\n\v\f\r]/g, ' ')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) return { ok: false, code: 'empty', message: 'There is nothing to save.' }
  if (text.length > max) return { ok: false, code: 'too_long', message: `The text is ${text.length} characters; the limit is ${max}.` }
  const kind = findSecret(text)
  if (kind) return { ok: false, code: 'secret_shaped', message: `This looks like a ${LABELS[kind]}. It was not saved: credentials never go into memory.` }
  return { ok: true, text }
}

const LABELS = { private_key: 'private key', token: 'access token or API key', password: 'password', card_number: 'card number', iban: 'bank account number (IBAN)' }

const luhn = (raw) => {
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

const ibanOk = (raw) => {
  const iban = raw.replace(/ /g, '')
  if (iban.length < 15 || iban.length > 34) return false
  let remainder = 0
  for (const ch of iban.slice(4) + iban.slice(0, 4)) {
    const value = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97
  }
  return remainder === 1
}

const DETECTORS = [
  { kind: 'private_key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { kind: 'token', pattern: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { kind: 'token', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}/g },
  { kind: 'token', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g },
  { kind: 'token', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'token', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: 'token', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}/g },
  { kind: 'password', pattern: /\b(?:password|passwd|pwd|passphrase|secret|token|api[ _-]?key|kodeord|adgangskode)\b\s*(?:is|er|=|:)\s*\S{6,}/gi },
  { kind: 'card_number', pattern: /\b\d(?:[ -]?\d){12,18}\b/g, valid: luhn },
  { kind: 'iban', pattern: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g, valid: ibanOk },
]

/** Every credential-shaped span of `text`, in order and without overlap (the earlier, longer one wins). */
export function scanSecrets(text) {
  const found = []
  for (const { kind, pattern, valid } of DETECTORS) {
    for (const match of text.matchAll(pattern)) {
      if (!valid || valid(match[0])) found.push({ kind, start: match.index, end: match.index + match[0].length })
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end)
  const spans = []
  for (const span of found) if (!spans.length || span.start >= spans.at(-1).end) spans.push(span)
  return spans
}

/** The kind of the first credential-shaped span, or null. */
export const findSecret = (text) => scanSecrets(text)[0]?.kind ?? null

/** `text` with each credential-shaped span replaced by [redacted] (for logs, where refusing to record a turn would be worse). */
export function redactSecrets(text) {
  let out = ''
  let at = 0
  for (const { start, end } of scanSecrets(text)) {
    out += `${text.slice(at, start)}[redacted]`
    at = end
  }
  return out + text.slice(at)
}
