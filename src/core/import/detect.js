import { slugify } from '../config/profile.js'
import { detectDelimiter, normalizeHeader, parseCsvWithLines, parseValueNote } from '../lib/portfolioCsv.js'

// Guesses which broker format a file has (from its column headers only) and which of the user's accounts it likely
// belongs to, so the import wizard can pre-select a destination. The parser reads any table with recognisable
// columns; these format names only help the guess and the "this looks like ..." warning.

export const BROKER_LABEL = { nordnet: 'Nordnet export', saxo: 'Saxo Bank export', danske: 'Danske Bank export', note: 'Text note', unknown: 'Unknown format' }

// An account "belongs" to a broker format when its name says so - no per-user configuration needed.
const NAME_BROKER = { nordnet: /nordnet/i, saxo: /saxo/i, danske: /danske/i }
const brokerOfAccount = (p) => Object.entries(NAME_BROKER).find(([, re]) => re.test(p.name))?.[0] ?? null

/** Which account a filename points at: the longest account name / id contained in it ("saxo-holdings-2025.csv" -> Saxo). */
export function filenameHint(filename = '', portfolios = []) {
  const f = `-${slugify(String(filename).replace(/\.[a-z0-9]+$/i, ''))}-`
  let best = null
  for (const p of portfolios) {
    for (const key of [slugify(p.name), p.id]) {
      if (key.length >= 3 && f.includes(`-${key}-`) && (!best || key.length > best.len)) best = { id: p.id, len: key.length }
    }
  }
  if (best) return best.id
  if (/bitcoin|crypto|krypto/.test(f)) return portfolios.find((p) => p.kind === 'crypto')?.id ?? null
  return null
}

/**
 * @param {string} text
 * @param {string} filename
 * @param {{ portfolios: {id, name, kind}[], baseCurrency: string }} ctx
 * @returns {{ broker: keyof typeof BROKER_LABEL, candidates: string[], suggested: string|null }}
 */
export function detectSource(text, filename = '', { portfolios = [], baseCurrency = 'USD' } = {}) {
  const clean = String(text ?? '').replace(/^﻿/, '')
  const rows = parseCsvWithLines(clean, detectDelimiter(clean)).rows.slice(0, 8)
  const headers = rows.flat().map(normalizeHeader).filter(Boolean)
  const has = (word) => headers.some((h) => h === word || h.startsWith(word + ' ') || h.endsWith(' ' + word) || h.includes(' ' + word + ' '))
  const contains = (frag) => headers.some((h) => h.includes(frag))

  let broker = 'unknown'
  if (has('aktivklasse') && (contains('morningstar') || has('åbningskurs') || has('markedsstatus'))) broker = 'saxo'
  else if (has('værdipapir') && has('beholdning')) broker = 'danske'
  else if (has('navn') && has('antal') && (contains('gak') || contains('belåning'))) broker = 'nordnet'
  else if (parseValueNote(clean, baseCurrency)) broker = 'note'

  // Several accounts can share one broker (two Nordnet accounts): then the user decides.
  const candidates = portfolios.filter((p) => brokerOfAccount(p) === broker).map((p) => p.id)
  const hint = filenameHint(filename, portfolios)
  let suggested = null
  if (hint && (candidates.length === 0 || candidates.includes(hint))) suggested = hint
  else if (candidates.length === 1) suggested = candidates[0]
  else if (portfolios.length === 1) suggested = portfolios[0].id
  return { broker, candidates, suggested }
}
