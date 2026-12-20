// Instrument identity: is this market-data listing the instrument the file describes? Pure (no network).
//
// A ticker is only accepted for a name when the listing's own metadata agrees with the file on what actually distinguishes instruments:
// the share class (Mærsk A is not Mærsk B, "A5" is not "B5"), accumulating vs distributing, UCITS vs a US fund, and the words of the
// name itself. Anything that cannot be shown to agree is "unresolved" - never a similar instrument.

// ---------------------------------------------------------------------------------------------------------------- text
// Windows-1252 renders UTF-8 bytes as e.g. "Ã¦" for "æ". Undo that only when every character maps back to a byte and the result is valid UTF-8.
const CP1252 = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' }
const BYTE_OF = new Map(Object.entries(CP1252).map(([byte, ch]) => [ch, Number(byte)]))
const MOJIBAKE = /[ÂÃ][-¿¡-¿‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/

export function fixMojibake(text) {
  const s = String(text ?? '')
  if (!MOJIBAKE.test(s)) return s
  const bytes = []
  for (const ch of s) {
    const code = ch.codePointAt(0)
    const byte = code < 256 ? code : BYTE_OF.get(ch)
    if (byte == null) return s
    bytes.push(byte)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes))
  } catch {
    return s
  }
}

/** Lower case, æøå -> ae oe aa, accents removed: "A.P. Møller - Mærsk" -> "a.p. moeller - maersk". */
export const fold = (text) => fixMojibake(text).toLowerCase().replace(/æ/g, 'ae').replace(/ø/g, 'oe').replace(/å/g, 'aa').replace(/ß/g, 'ss').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')

// ---------------------------------------------------------------------------------------------------------------- describing a name
const GENERIC = new Set('inc incorporated corp corporation co company plc ltd limited llc lp ab as asa oyj nv sa ag se spa holding holdings the and of de class cl kl series etf etp fund fond'.split(' '))
const CURRENCY = new Set('usd eur dkk sek nok gbp chf jpy cad aud'.split(' '))
const ACC = /^(acc|accumulating|accumulation|akkumulerende|akk)$/
const DIST = /^(dist|distributing|distribution|udbetalende)$/
const SHARE_CLASS = /^[a-d]\d?$/ // "a", "b", "a5", "d5"

/**
 * @returns {{ core: string[], shareClass: string | null, marks: Set<string> }}
 *   core = the words that name the issuer / fund (folded, no legal suffixes, no initials); marks = 'acc' | 'dist' | 'ucits'
 */
export function describeName(name) {
  const words = fold(name)
    .replace(/\ba\s?\/\s?s\b|\ba\.s\b/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const marks = new Set()
  const core = []
  for (const w of words) {
    if (ACC.test(w)) marks.add('acc')
    else if (DIST.test(w)) marks.add('dist')
    else if (w === 'ucits') marks.add('ucits')
    else if (!GENERIC.has(w) && !CURRENCY.has(w)) core.push(w)
  }
  let shareClass = null
  if (core.length > 1 && SHARE_CLASS.test(core[core.length - 1])) shareClass = core.pop()
  return { core: core.filter((w) => w.length > 1), shareClass, marks }
}

// ---------------------------------------------------------------------------------------------------------------- comparing
function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return row[b.length]
}

// Only abbreviations that are really used in fund / company names - a general "letters in order" rule would match "mrk" to "market".
const ABBREVIATIONS = { grp: 'group', gruppen: 'group', intl: 'international', mgmt: 'management', svcs: 'services', natl: 'national', hldgs: 'holdings', cos: 'companies' }

/** A word from the file vs a word from the listing: equal, the start of it ("scan" / "scandinavian"), a known abbreviation ("grp" / "group"), or one typo apart (5+ letters). */
export const tokenMatches = (f, c) => f === c || (f.length >= 3 && c.startsWith(f)) || ABBREVIATIONS[f] === c || (f.length >= 5 && c.length >= 5 && editDistance(f, c) <= 1)

// A share-class letter also lives in the ticker: MAERSK-A.CO, NOVO-B.CO
const classOfSymbol = (symbol) => String(symbol ?? '').toLowerCase().match(/-([a-d])\.[a-z]+$/)?.[1] ?? null

/**
 * Does a listing match the instrument the file describes?
 * @param {string} fileName
 * @param {{ names: string[], symbol?: string }} listing  every name the market-data source gives it (long name, short name, ...)
 * @param {{ curated?: boolean }} [opts]  curated = the ticker comes from a trusted source (the file's own symbol, the built-in dictionary):
 *        the name words are not required to agree (companies get renamed), but the distinguishing properties still must not contradict.
 * @returns {{ ok: boolean, score: number, reasons: string[] }}
 */
export function assessMatch(fileName, listing, { curated = false } = {}) {
  const f = describeName(fileName)
  const cands = listing.names.filter(Boolean).map(describeName)
  const classes = new Set([...cands.map((c) => c.shareClass), classOfSymbol(listing.symbol)].filter(Boolean))
  const marks = new Set(cands.flatMap((c) => [...c.marks]))
  const reasons = []

  // what distinguishes one instrument from its siblings: must not contradict
  if (f.shareClass && classes.size && !classes.has(f.shareClass)) reasons.push(`share class ${f.shareClass.toUpperCase()} in the file, ${[...classes].join('/').toUpperCase()} at the source`)
  if (f.shareClass && /\d/.test(f.shareClass) && !classes.has(f.shareClass)) reasons.push(`share class ${f.shareClass.toUpperCase()} is not part of the listing's name`)
  if (f.marks.has('acc') && !marks.has('acc') && !marks.has('ucits')) reasons.push('the file says Acc (accumulating) but the listing is neither accumulating nor UCITS')
  if (f.marks.has('dist') && marks.has('acc')) reasons.push('the file says distributing but the listing is accumulating')

  // the words of the name
  let covered = 1
  if (!curated) {
    covered = 0
    for (const c of cands) covered = Math.max(covered, f.core.length ? f.core.filter((w) => c.core.some((cw) => tokenMatches(w, cw))).length / f.core.length : 0)
    if (covered < 1) reasons.push(f.core.length ? 'the name does not match' : 'the file gives no name to compare')
  }
  // score = how much of the name matched. Share class and Acc / UCITS only EXCLUDE a listing (above); they must not rank one secondary
  // listing over another ("Constellation Energy Class A" on a Swiss line over the home one).
  const score = covered
  // classMatched: the source itself confirms the share class the file names (else it is only "not contradicted")
  return { ok: reasons.length === 0, score, reasons, classMatched: !!f.shareClass && classes.has(f.shareClass) }
}

// ---------------------------------------------------------------------------------------------------------------- searching
const RAW_DROP = /^\(?(acc|accumulating|dist|distributing|etf|etp|usd|eur|dkk|sek|nok|gbp|chf)\)?$/i

/**
 * Search phrases for a name, most specific first. Yahoo's search is picky (the exact file name often finds nothing while one distinctive
 * word does), so a name is tried as given, without share-class / currency / Acc words, with "UCITS ETF" for accumulating funds, and then by
 * its longest words - each also without a trailing "s" (a stray genitive: "Mærsks").
 */
export function queryVariants(name) {
  const clean = fixMojibake(name).replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const d = describeName(clean)
  const words = clean.split(' ').filter((w) => !RAW_DROP.test(w))
  const bare = (d.shareClass && words.at(-1)?.toLowerCase() === d.shareClass ? words.slice(0, -1) : words).join(' ')
  const out = [clean, bare]
  if (d.marks.has('acc') || d.marks.has('ucits')) out.push(`${bare.replace(/\bucits\b/i, '').trim()} UCITS ETF`.replace(/\s+/g, ' '))
  // A single distinctive word only for SHORT names ("Mærsks"); for a long fund name it would just list a whole fund family.
  const longest = d.core.length <= 2 ? [...new Set(d.core)].filter((w) => w.length >= 5).sort((a, b) => b.length - a.length) : []
  for (const w of longest) out.push(w, ...(w.length >= 6 && w.endsWith('s') ? [w.slice(0, -1)] : []))
  return [...new Set(out.map((q) => fold(q).replace(/[^a-z0-9&. -]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 6)
}

/** Yahoo quote type -> the app's asset class (null = not something this app values as a security). */
export const classOfType = (type) => ({ EQUITY: 'stock', ETF: 'etf', MUTUALFUND: 'etf' })[String(type ?? '').toUpperCase()] ?? null
