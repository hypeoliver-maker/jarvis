import { describe, expect, it } from 'vitest'
import { cleanText, findSecret, redactSecrets, scanSecrets } from './sanitize.js'

// Invisible characters are built from code points, never written out: a test that hides characters in its own source proves nothing to a reader.
const at = (...codes) => String.fromCodePoint(...codes)

describe('cleanText', () => {
  it('trims, collapses every run of whitespace (line breaks and tabs included) to one space, and composes accents (NFC)', () => {
    expect(cleanText('  I prefer \n\t short   answers.  ')).toEqual({ ok: true, text: 'I prefer short answers.' })
    expect(cleanText(`Cafe${at(0x301)}`)).toEqual({ ok: true, text: `Caf${at(0xe9)}` })
  })

  it('removes control characters and invisible or direction-changing ones (they can hide instructions from a reader)', () => {
    const hidden = ['a', at(0x200b), 'b', at(0x202e), 'c', at(0x07), 'd', at(0xfeff), 'e', at(0x2028), 'f', at(0x2066), 'g'].join('')
    expect(cleanText(hidden)).toEqual({ ok: true, text: 'abcdefg' })
  })

  it('removes the Unicode tag characters that can smuggle invisible ASCII text past a reader', () => {
    const smuggled = `visible${at(0xe0069, 0xe0067, 0xe006e, 0xe006f, 0xe0072, 0xe0065)}`
    expect(cleanText(smuggled)).toEqual({ ok: true, text: 'visible' })
  })

  it('keeps the joiner inside an emoji sequence (a family is one symbol, not three)', () => {
    const family = at(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467)
    expect(cleanText(`A${family}B`)).toEqual({ ok: true, text: `A${family}B` })
  })

  it('keeps everything a person writes: unicode, emoji, punctuation, quotes and braces', () => {
    const written = 'Jeg elsker æbler, øl & å! "Quoted" {json-ish} 😀 日本語'
    expect(cleanText(written)).toEqual({ ok: true, text: written })
  })

  it.each([['undefined', undefined], ['a number', 5], ['an object', {}], ['null', null]])('refuses %s as not_text', (_what, value) => {
    expect(cleanText(value)).toMatchObject({ ok: false, code: 'not_text' })
  })

  it.each([['nothing', ''], ['spaces', '   '], ['a line break and a tab', '\n\t'], ['only invisible characters', at(0x200b, 0x200b)]])('refuses %s as empty (nothing is left after cleaning)', (_what, value) => {
    expect(cleanText(value)).toMatchObject({ ok: false, code: 'empty' })
  })

  it('counts the length AFTER cleaning: 300 characters pass (padding does not count), 301 do not', () => {
    expect(cleanText(`${'a'.repeat(300)}   `)).toMatchObject({ ok: true })
    expect(cleanText('a'.repeat(301))).toMatchObject({ ok: false, code: 'too_long' })
    expect(cleanText('a'.repeat(11), { max: 10 })).toMatchObject({ ok: false, code: 'too_long' })
    expect(cleanText('a'.repeat(10), { max: 10 })).toMatchObject({ ok: true })
  })

  it('refuses text that looks like a credential, and says which kind without repeating it', () => {
    const refused = cleanText('my password is hunter2!')
    expect(refused).toMatchObject({ ok: false, code: 'secret_shaped' })
    expect(refused.message).toContain('password')
    expect(refused.message).not.toContain('hunter2')
  })
})

describe('credential detection', () => {
  // Published documentation examples only: no real key, card or account is used anywhere.
  it.each([
    ['a PEM private key header', '-----BEGIN RSA PRIVATE KEY-----', 'private_key'],
    ['an sk- API key', 'key sk-proj1234567890abcdefghij ok', 'token'],
    ['a GitHub token', `ghp_${'a1'.repeat(18)}`, 'token'],
    ['a Slack token', 'xoxb-1234567890-abcdefghij', 'token'],
    ['an AWS access key id (the documentation example)', 'AKIAIOSFODNN7EXAMPLE', 'token'],
    ['a Google API key shape', `AIza${'B'.repeat(35)}`, 'token'],
    ['a JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123456', 'token'],
    ['"password is" in English', 'the password is hunter2!', 'password'],
    ['"kodeord:" in Danish', 'kodeord: hemmelig123', 'password'],
    ['an API key assignment', 'API key = abcdef123456', 'password'],
    ['a card number (the standard test Visa)', 'card 4111 1111 1111 1111 exp 12/29', 'card_number'],
    ['a card number with hyphens', '4111-1111-1111-1111', 'card_number'],
    ['a card number without separators', '4111111111111111', 'card_number'],
    ['an IBAN with spaces (the documentation example)', 'GB82 WEST 1234 5698 7654 32', 'iban'],
    ['an IBAN without spaces', 'DE89370400440532013000', 'iban'],
  ])('flags %s', (_what, text, kind) => {
    expect(findSecret(text)).toBe(kind)
  })

  it.each([
    'I prefer short answers.',
    'My token bucket implementation is fast',
    'The secret to a good pasta is patience',
    'my password manager is 1Password',
    'The token is the key',
    'password: x',
    'card 4111 1111 1111 1112', // fails the Luhn check: not a card
    'order 1234 5678 9012 (12 digits)',
    'call +45 12 34 56 78',
    'born 2026-09-26',
    '12345678901234567890 twenty digits',
    'GB82 WEST 1234 5698 7654 33', // fails the IBAN check
    'a task-force-of-many-people-working-together',
  ])('does not flag ordinary text: %j', (text) => {
    expect(findSecret(text)).toBeNull()
  })

  it('scanSecrets finds every span, in order, without overlap', () => {
    const text = 'pay 4111 1111 1111 1111 and GB82 WEST 1234 5698 7654 32 now'
    const spans = scanSecrets(text)
    expect(spans.map((s) => [s.kind, text.slice(s.start, s.end)])).toEqual([['card_number', '4111 1111 1111 1111'], ['iban', 'GB82 WEST 1234 5698 7654 32']])
  })

  it('redactSecrets replaces each span with [redacted] and leaves the rest as written', () => {
    expect(redactSecrets('use the password is hunter2! ok')).toBe('use the [redacted] ok')
    expect(redactSecrets('card 4111 1111 1111 1111 expires 12/29')).toBe('card [redacted] expires 12/29')
    expect(redactSecrets('nothing to hide, æøå')).toBe('nothing to hide, æøå')
  })
})
