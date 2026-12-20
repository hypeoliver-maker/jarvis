import { approxToBase, COMMA_DECIMAL, CURRENCIES } from '../config/currencies.js'
import { fixMojibake } from './instrument.js'
import { cleanTicker, normName } from './tickers.js'

// Broker-CSV -> sanitized positions. Pure (no fs / DOM), so it runs in Node (dev-server import,
// CLI) and in tests.
//
// PRIVACY MODEL - allow-list, not block-list:
//   1. Only columns recognised as name / ticker / quantity / cost / value / price / currency /
//      type / exchange are ever read. Every other column is dropped at parse time and only its
//      *header* is reported (so you can see what was thrown away).
//   2. Headers that look personal (account no., holder, CPR, IBAN, e-mail, address ...) are
//      blocked even if they would otherwise match.
//   3. Text cells that ARE kept (names, tickers) are scrubbed for CPR-, IBAN-, e-mail- and
//      account-number-like patterns.
//   4. Raw rows are never returned, logged or stored - not even for skipped rows (line numbers only).

export const MAX_BYTES = 2_000_000
const MAX_ROWS = 5_000

// ---- header vocabulary (normalised: lowercase, non-alphanumerics -> single space) -----------------
const FIELDS = {
  ticker: ['ticker', 'symbol', 'tickersymbol', 'ticker symbol', 'instrument symbol', 'yahoo ticker', 'kode'],
  costTotal: ['anskaffelsessum', 'anskaffelsesværdi', 'købsværdi', 'kostværdi', 'total cost', 'cost basis', 'cost value', 'book value', 'invested', 'investeret', 'indkøbsværdi'],
  cost: ['gav', 'gak', 'gennemsnitlig anskaffelsespris', 'gennemsnitlig anskaffelseskurs', 'anskaffelsespris', 'anskaffelseskurs', 'gennemsnitskurs', 'avg price', 'average price', 'avg cost', 'average cost', 'average open price', 'cost price', 'kostpris', 'købskurs', 'købspris', 'buy price', 'open price'],
  value: ['markedsværdi', 'aktuel værdi', 'nuværende værdi', 'værdi', 'market value', 'current value', 'value', 'marketvalue', 'kursværdi'],
  price: ['seneste kurs', 'aktuel kurs', 'kurs', 'last price', 'current price', 'price', 'pris', 'close', 'last', 'markedskurs'],
  quantity: ['antal stk', 'antal', 'stk', 'qty', 'quantity', 'amount', 'units', 'shares', 'beholdning', 'holding', 'mængde', 'position'],
  currency: ['valuta', 'currency', 'ccy', 'handelsvaluta', 'instrumentvaluta', 'instrument currency', 'val'],
  // Gain/loss in a stated currency. Only used to derive a cost when the file has no cost column at all.
  gain: ['g t dkk', 'gevinst tab dkk', 'gevinst tab i alt dkk', 'afkast dkk', 'pnl dkk', 'profit loss dkk'],
  type: ['instrumenttype', 'instrument type', 'værdipapirtype', 'asset class', 'asset type', 'assetklasse', 'aktivklasse', 'kategori', 'category', 'type'],
  exchange: ['børs', 'exchange', 'handelsplads', 'mic', 'listing'],
  name: ['instrument name', 'security name', 'værdipapirnavn', 'instrument', 'værdipapir', 'security', 'description', 'beskrivelse', 'produkt', 'product', 'navn', 'name', 'papir', 'asset', 'aktie'],
}
// Claimed in this order so e.g. "avg price" becomes cost before "price" can take it.
const FIELD_ORDER = ['ticker', 'costTotal', 'cost', 'value', 'price', 'quantity', 'currency', 'type', 'exchange', 'gain', 'name']

// Anything that smells personal is blocked outright, even if it also matches a field above.
const DENY_HEADER = new RegExp(
  '\\b(' +
    [
      'konto\\w*', 'account\\w*', 'acct', 'iban', 'reg nr', 'regnr', 'registration', 'swift', 'bic', 'cpr', 'ssn', 'personnummer', 'personal', 'social',
      'kunde\\w*', 'customer\\w*', 'client\\w*', 'cid', 'owner', 'ejer\\w*', 'holder', 'first name', 'firstname', 'last name', 'lastname', 'full name', 'fullname',
      'surname', 'fornavn', 'efternavn', 'adresse', 'address', 'postnr', 'postal', 'zip', 'telefon', 'phone', 'mobil\\w*', 'e mail', 'email', 'mail',
      'fødsel\\w*', 'birth\\w*', 'nationalitet', 'nationality', 'tin', 'skat\\w*', 'tax id', 'passport', 'pas',
    ].join('|') +
    ')\\b',
)

// Invisible characters (soft hyphen, zero-width, BOM) are dropped, not turned into spaces:
// Nordnet writes "Belånings­vaerdi" and it must stay one word.
const norm = (s) => String(s ?? '').toLowerCase().replace(/[­​-‍﻿]/g, '').replace(/[^a-z0-9æøå]+/g, ' ').trim()

// Columns that look like value/price but mean something else (collateral value, margin...): never used.
const NEVER_CLAIM = /belåning|lending|collateral|margin/
const matchHeader = (h, alias) => h === alias || h.startsWith(alias + ' ') || h.endsWith(' ' + alias) || h.includes(' ' + alias + ' ')

// ---- scrubbing ----------------------------------------------------------------------------------
const PII_PATTERNS = [
  /\b\d{6}[- ]?\d{4}\b/g, // CPR-like: 010190-1234
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7} ?[A-Z0-9]{1,4}\b/g, // IBAN
  /[^\s@]+@[^\s@]+\.[^\s@]+/g, // e-mail
  /\b\d{4}[- ]\d{6,10}\b/g, // reg.nr + account no.
  /\b\d{8,}\b/g, // any long digit run (account / phone numbers)
]

/** @returns {{ text: string, hits: number }} */
export function scrubText(value) {
  let text = [...String(value ?? '')].map((c) => (c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127 ? ' ' : c)).join('').trim()
  let hits = 0
  for (const re of PII_PATTERNS) {
    text = text.replace(re, () => (hits++, '[redacted]'))
  }
  return { text: text.slice(0, 80), hits }
}

// ---- CSV tokenising -------------------------------------------------------------------------------
export function detectDelimiter(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 8)
  const counts = { ';': 0, ',': 0, '\t': 0 }
  for (const line of lines) {
    let inQ = false
    for (const c of line) {
      if (c === '"') inQ = !inQ
      else if (!inQ && c in counts) counts[c]++
    }
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]
  return best[1] > 0 ? best[0] : ','
}

/** Rows plus the 1-based physical line each row starts on (blank lines are dropped but still counted). */
export function parseCsvWithLines(text, delimiter) {
  const rows = []
  const lines = []
  let row = []
  let field = ''
  let inQ = false
  let line = 1
  let rowLine = 1
  const endRow = () => {
    row.push(field)
    field = ''
    if (row.some((c) => c.trim() !== '')) {
      rows.push(row)
      lines.push(rowLine)
    }
    row = []
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else inQ = false
      } else {
        if (c === '\n') line++
        field += c
      }
    } else if (c === '"' && field === '') inQ = true
    else if (c === delimiter) {
      row.push(field)
      field = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      endRow()
      line++
      rowLine = line
    } else field += c
  }
  endRow()
  return { rows, lines }
}

export const parseCsv = (text, delimiter) => parseCsvWithLines(text, delimiter).rows

// ---- numbers, currencies ---------------------------------------------------------------------------
/**
 * "1.234,56" | "1,234.56" | "1234,5" | "(12)" | "12 %" | "1 234,00 kr" -> number, or null.
 * `commaDecimal` breaks the tie for a lone separator with exactly three digits after it
 * ("1.234" in a ';' Danish file is a thousand; in a ',' English file it is a decimal).
 */
export function parseNumber(input, commaDecimal = true) {
  let s = String(input ?? '').trim()
  if (!s) return null
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s)
  s = s.replace(/[^\d.,]/g, '')
  if (!/\d/.test(s)) return null

  const dots = (s.match(/\./g) ?? []).length
  const commas = (s.match(/,/g) ?? []).length
  if (dots && commas) {
    const decimalSep = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ','
    const thousandSep = decimalSep === '.' ? ',' : '.'
    s = s.split(thousandSep).join('').replace(decimalSep, '.')
  } else if (dots > 1 || commas > 1) {
    s = s.replace(/[.,]/g, '') // repeated separator = thousands
  } else if (dots || commas) {
    const sep = dots ? '.' : ','
    const tail = s.length - s.indexOf(sep) - 1
    const isDecimal = tail !== 3 ? true : sep === ',' ? commaDecimal : !commaDecimal
    s = isDecimal ? s.replace(sep, '.') : s.replace(sep, '')
  }
  const n = Number(s)
  return Number.isFinite(n) ? (negative ? -n : n) : null
}

const CURRENCY_RE = new RegExp(`\\b(${CURRENCIES.join('|')})\\b`, 'i')
const headerCurrency = (h) => CURRENCY_RE.exec(String(h ?? ''))?.[1]?.toUpperCase() ?? null

/** 'supported' | 'unsupported' | 'none' + the code. */
function readCurrency(cell) {
  const c = String(cell ?? '').trim().toUpperCase()
  if (!c) return { kind: 'none', code: null }
  if (CURRENCIES.includes(c)) return { kind: 'supported', code: c }
  return /^[A-Z]{3}$/.test(c) ? { kind: 'unsupported', code: c } : { kind: 'none', code: null }
}

// ---- tickers, classes --------------------------------------------------------------------------------
const MIC_SUFFIX = { XNAS: '', XNYS: '', ARCX: '', BATS: '', XASE: '', XCSE: '.CO', XETR: '.DE', XLON: '.L', XSTO: '.ST', XHEL: '.HE', XOSL: '.OL', XPAR: '.PA', XAMS: '.AS', XSWX: '.SW', XMIL: '.MI', XMAD: '.MC', XTSE: '.TO' }
const EXCHANGE_WORDS = [
  [/copenhagen|københavn|\bcse\b|\bcph\b/i, '.CO'],
  [/xetra|frankfurt|\bfra\b/i, '.DE'],
  [/london|\blse\b/i, '.L'],
  [/stockholm|\bsto\b/i, '.ST'],
  [/helsinki|\bhel\b/i, '.HE'],
  [/\boslo\b|\bosl\b/i, '.OL'],
  [/paris|euronext p/i, '.PA'],
  [/amsterdam|euronext a/i, '.AS'],
  [/nasdaq(?! copenhagen)|\bnyse\b|new york|\bnms\b|\bnyq\b/i, ''],
]
const CURRENCY_SUFFIX = { DKK: '.CO', SEK: '.ST', NOK: '.OL', GBP: '.L', CHF: '.SW' }

/** @returns {{ ticker: string|null, guessed: boolean }} Yahoo-style ticker. */
export function normalizeTicker(raw, { currency, exchange } = {}) {
  let t = cleanTicker(raw) ?? '' // "NBIS US", "NASDAQ:NBIS", "GMAB DC" -> plain Yahoo style
  if (!t) return { ticker: null, guessed: false }
  let suffix = null
  if (t.includes(':')) {
    const [base, mic] = t.split(':')
    t = base
    if (mic in MIC_SUFFIX) suffix = MIC_SUFFIX[mic]
  }
  t = t.replace(/\s+/g, '-')
  if (!/^[A-Z0-9.\-^=]{1,15}$/.test(t)) return { ticker: null, guessed: false }
  if (t.includes('.')) return { ticker: t, guessed: false }
  if (suffix == null && exchange) {
    const mic = String(exchange).trim().toUpperCase()
    if (mic in MIC_SUFFIX) suffix = MIC_SUFFIX[mic]
    else suffix = EXCHANGE_WORDS.find(([re]) => re.test(exchange))?.[1] ?? null
  }
  if (suffix != null) return { ticker: t + suffix, guessed: false }
  const byCurrency = CURRENCY_SUFFIX[currency]
  return byCurrency ? { ticker: t + byCurrency, guessed: true } : { ticker: t, guessed: false }
}

const COINS = {
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', XRP: 'ripple', ADA: 'cardano', DOGE: 'dogecoin', LTC: 'litecoin', DOT: 'polkadot', LINK: 'chainlink',
  AVAX: 'avalanche-2', BNB: 'binancecoin', USDT: 'tether', USDC: 'usd-coin', XLM: 'stellar', ATOM: 'cosmos', TRX: 'tron', BCH: 'bitcoin-cash',
  BITCOIN: 'bitcoin', ETHEREUM: 'ethereum', SOLANA: 'solana', RIPPLE: 'ripple', CARDANO: 'cardano', DOGECOIN: 'dogecoin', LITECOIN: 'litecoin',
}

const ETF_NAME = /\b(etf|etp|ucits|index|indeks|ishares|vanguard|xtrackers|spdr|invesco|amundi|wisdomtree|lyxor|investeringsforening|invest)\b/i

function classify(type, name, defaultClass) {
  const t = norm(type)
  if (/cash|kontant|likvid|saldo/.test(t)) return { cls: 'cash' }
  if (/krypto|crypto|coin|digital/.test(t)) return { cls: 'crypto' }
  if (/etf|etp|fond|fund|investeringsforening|invf|indeks|index|ucits/.test(t)) return { cls: 'etf' }
  if (/obligation|bond|rente/.test(t)) return { cls: 'etf', note: 'bond counted under ETFs' }
  if (/aktie|stock|equity|share|common/.test(t)) return { cls: 'stock' }
  if (defaultClass && !(defaultClass === 'crypto' && ETF_NAME.test(name))) return { cls: defaultClass, defaulted: true } // an account type is a guess, never evidence
  return { cls: ETF_NAME.test(name) ? 'etf' : 'stock' }
}

const CASH_NAME = /^(cash|kontanter|kontant|likvider|likvid|saldo|indestående|cash balance|bank)\b/i
const SUMMARY_ROW = /^(total|i alt|sum|subtotal|i alt\b)/i

// ---- main -------------------------------------------------------------------------------------------------
/**
 * @param text raw CSV text
 * @param opts.mode 'auto' (live tickers where resolvable) | 'snapshot' (use the file's values as manual prices)
 * @param opts.defaultClass asset class assumed when the file has no type column (e.g. 'crypto' for a crypto-exchange account)
 * @param opts.now epoch ms stamped on snapshot positions
 * @param opts.baseCurrency the user's base currency: assumed for value columns that name no currency
 * @param opts.tickerHints { normName(name): ticker } used for a row with no ticker, or one Yahoo does not know (see core/import/pipeline.js)
 * @param opts.classHints { ticker | normName(name): 'stock' | 'etf' } what the market-data source says the instrument is; replaces a class that was only a default
 * @param opts.unresolved { normName(name): reason } names that could not be matched to live data: kept as file values, explicitly marked
 */
export function parsePortfolioCsv(text, { mode = 'auto', defaultClass = null, now = Date.now(), snapshotTickers = [], baseCurrency = 'USD', tickerHints = {}, classHints = {}, unresolved = {} } = {}) {
  const fail = (error, extra = {}) => ({ ok: false, error, ...extra })
  const noLive = new Set(snapshotTickers)
  const clean = String(text ?? '').replace(/^﻿/, '')
  if (!clean.trim()) return fail('The file is empty.')
  if (clean.length > MAX_BYTES) return fail('The file is larger than 2 MB - is it really a portfolio export?')

  const delimiter = detectDelimiter(clean)
  const { rows: table, lines: lineOf } = parseCsvWithLines(clean, delimiter)
  if (table.length > MAX_ROWS) return fail(`More than ${MAX_ROWS} rows - is it really a portfolio export?`)
  const commaDecimal = delimiter !== ','

  // Find the header row (exports often start with report titles).
  let headerIdx = -1
  let map = null
  for (let i = 0; i < Math.min(table.length, 25); i++) {
    const m = mapHeaders(table[i])
    if ((m.claimed.has('name') || m.claimed.has('ticker')) && m.claimed.has('quantity')) {
      headerIdx = i
      map = m
      break
    }
  }
  if (!map) {
    // Not a table - maybe a one-line note such as "I have 8.250,40 kr in bitcoin".
    const note = parseValueNote(clean, baseCurrency)
    if (note) return note
    const seen = (table[0] ?? []).map((h) => scrubText(h).text).filter(Boolean).slice(0, 12)
    return fail('Could not find the needed columns (an instrument name or ticker, and a quantity).', { headersSeen: seen })
  }

  const headers = table[headerIdx]
  const col = (field) => map.claimed.get(field)
  const report = {
    delimiter: delimiter === '\t' ? 'tab' : delimiter,
    headerLine: lineOf[headerIdx],
    keptColumns: FIELD_ORDER.filter((f) => col(f) != null).map((f) => ({ field: f, header: scrubText(headers[col(f)]).text })),
    blockedColumns: map.denied.map((i) => scrubText(headers[i]).text || '(blank)'),
    ignoredColumns: map.ignored.map((i) => scrubText(headers[i]).text || '(blank)'),
    rowsRead: 0,
    rowsKept: 0,
    skipped: [], // { line, reason } - never row content
    redactedCells: 0,
    warnings: [],
  }

  const valueCurHint = col('value') != null ? headerCurrency(headers[col('value')]) : null
  const costCurHint = col('cost') != null ? headerCurrency(headers[col('cost')]) : col('costTotal') != null ? headerCurrency(headers[col('costTotal')]) : null
  const gainCurHint = col('gain') != null ? headerCurrency(headers[col('gain')]) : null
  // A bare "Name"/"Navn" could be a person's name in some exports; the preview lets you check before anything is saved.
  const nameHeader = col('name') != null ? norm(headers[col('name')]) : ''
  if (['navn', 'name', 'asset', 'aktie', 'papir', 'produkt', 'product', 'description', 'beskrivelse'].includes(nameHeader) && col('ticker') == null) {
    report.warnings.push(`Names were read from the generic column "${scrubText(headers[col('name')]).text}" - check in the preview that they are instruments, not people.`)
  }
  if (col('value') != null && !valueCurHint && col('currency') == null) report.warnings.push(`No currency found for the value column - assuming ${baseCurrency}.`)
  if (col('cost') == null && col('costTotal') == null) {
    report.warnings.push(col('gain') != null ? `No cost column - cost is derived as value minus the gain column "${scrubText(headers[col('gain')]).text}".` : 'No cost column found - profit/loss will not be shown.')
  }
  if (col('value') == null && col('price') == null && mode === 'snapshot') report.warnings.push('No value or price column - snapshot mode cannot price the rows.')

  const cell = (row, field) => (col(field) == null ? '' : String(row[col(field)] ?? '').trim())
  const skip = (line, reason) => report.skipped.push({ line, reason })

  const cashByCurrency = {}
  const merged = new Map()

  for (let r = headerIdx + 1; r < table.length; r++) {
    const row = table[r]
    const line = lineOf[r]
    report.rowsRead++

    const nameScrub = scrubText(fixMojibake(cell(row, 'name')))
    const tickerScrub = scrubText(cell(row, 'ticker'))
    report.redactedCells += nameScrub.hits + tickerScrub.hits
    // Some exports print a missing field as the word "null" (e.g. "McDonald's Corp. null").
    let name = (nameScrub.text === '[redacted]' ? '' : nameScrub.text).replace(/(^|\s)(null|undefined|nan)$/i, '').trim()
    const rawTicker = tickerScrub.text === '[redacted]' ? '' : tickerScrub.text

    if (SUMMARY_ROW.test(name)) continue // totals rows are not positions
    if (!name && !rawTicker) {
      skip(line, nameScrub.hits || tickerScrub.hits ? 'name/ticker contained personal data' : 'no name or ticker')
      continue
    }

    const cur = readCurrency(cell(row, 'currency'))
    if (cur.kind === 'unsupported') {
      skip(line, `unsupported currency ${cur.code}`)
      continue
    }

    const qty = parseNumber(cell(row, 'quantity'), commaDecimal)
    const value = parseNumber(cell(row, 'value'), commaDecimal)
    const price = parseNumber(cell(row, 'price'), commaDecimal)

    // What currency is the value in? A header hint ("Værdi DKK") wins. Otherwise compare the value with
    // quantity x price: a ratio near 1 means the row's own currency, anything else means the base currency
    // (e.g. a DKK export listing a USD share: value in DKK, price in USD).
    let valueCur = valueCurHint
    if (!valueCur && cur.code) {
      if (cur.code === baseCurrency) valueCur = baseCurrency
      else if (value > 0 && price > 0 && qty > 0) valueCur = Math.abs(value / (qty * price) - 1) < 0.25 ? cur.code : baseCurrency
      else valueCur = cur.code
    }
    valueCur = valueCur ?? baseCurrency
    const typeCell = cell(row, 'type')
    const { cls, note: classNote, defaulted } = classify(typeCell, name || rawTicker, defaultClass)

    // Cash lines go to the cash balance, not to positions.
    if (cls === 'cash' || (CASH_NAME.test(name) && !rawTicker)) {
      const amount = value ?? qty
      if (amount == null || amount <= 0) {
        skip(line, 'cash line without an amount')
        continue
      }
      const code = valueCurHint ?? cur.code ?? (CURRENCIES.includes(name.toUpperCase()) ? name.toUpperCase() : baseCurrency)
      cashByCurrency[code] = (cashByCurrency[code] ?? 0) + amount
      report.rowsKept++
      continue
    }

    if (qty == null || qty <= 0) {
      skip(line, 'no positive quantity')
      continue
    }

    const notes = classNote ? [classNote] : []
    const coinId = cls === 'crypto' ? COINS[rawTicker.toUpperCase()] ?? COINS[name.toUpperCase()] : null
    let { ticker, guessed } = coinId ? { ticker: null, guessed: false } : normalizeTicker(rawTicker, { currency: cur.code, exchange: cell(row, 'exchange') })
    // No ticker (a name-only file) or one Yahoo does not know: use the ticker the caller resolved from the name.
    const hint = coinId ? null : tickerHints[normName(name)]
    if (hint && (!ticker || noLive.has(ticker))) {
      ;({ ticker, guessed } = { ticker: hint, guessed: false })
      notes.push(`ticker ${hint} found from the name`)
    }
    // A class that was only a default (the account's type) yields to what the market-data source says the instrument is.
    const assetClass = (defaulted && !coinId && (classHints[ticker] ?? classHints[normName(name)])) || cls
    // A ticker the caller found no live price for (see server/localImport.js) falls back to the file's value.
    const unpriceable = !!ticker && noLive.has(ticker)
    if (unpriceable) notes.push(`no live price found for ${ticker} - using the file's value`)
    const live = mode !== 'snapshot' && !unpriceable && (coinId || ticker)
    if (!name) name = ticker ?? rawTicker
    if (guessed) notes.push(`exchange suffix guessed from ${cur.code}`)

    // Holding currency: what the price is quoted in.
    let holdingCur = cur.code
    if (!holdingCur && ticker) holdingCur = ticker.endsWith('.CO') ? 'DKK' : ticker.endsWith('.ST') ? 'SEK' : ticker.endsWith('.OL') ? 'NOK' : ticker.endsWith('.L') ? 'GBP' : ticker.endsWith('.SW') ? 'CHF' : null
    if (!live) holdingCur = valueCur
    holdingCur = holdingCur ?? valueCur

    // Cost per unit: from a cost column, a total, or (no cost column at all) value minus the gain column.
    let avgCost = null
    let derivedFromGain = false
    const costUnit = parseNumber(cell(row, 'cost'), commaDecimal)
    const costTotal = parseNumber(cell(row, 'costTotal'), commaDecimal)
    if (costUnit > 0) avgCost = costUnit
    else if (costTotal > 0) avgCost = costTotal / qty
    else if (col('cost') == null && col('costTotal') == null && col('gain') != null && value > 0) {
      const gain = parseNumber(cell(row, 'gain'), commaDecimal)
      if (gain != null && value - gain > 0 && (gainCurHint ?? valueCur) === valueCur) {
        avgCost = (value - gain) / qty
        derivedFromGain = true
      }
    }
    const costCur = derivedFromGain ? valueCur : costCurHint
    if (avgCost != null && costCur && costCur !== holdingCur) {
      notes.push(`cost is in ${costCur}, position in ${holdingCur} - cost ignored`)
      avgCost = null
    } else if (avgCost != null && live && holdingCur === 'GBP' && valueCur === baseCurrency && value > 0 && price > 0 && value / (qty * price) < approxToBase(baseCurrency).GBP / 10) {
      // London prices are quoted in pence: 1 GBP-priced unit "costs" ~100x too much if read as pounds.
      // A base-per-price ratio far below one pound's worth in the base currency gives it away.
      avgCost /= 100
      notes.push('cost is in pence (GBX) - converted to GBP')
    } else if (avgCost != null && !costCur && !live && cur.code && cur.code !== holdingCur) {
      // Typical Nordnet layout: cost per unit in the instrument's currency (USD), value in DKK.
      // The file's own numbers give the rate: value / (quantity x price) - no external FX needed.
      if (value > 0 && price > 0) {
        avgCost *= value / (qty * price)
        notes.push(`cost converted ${cur.code}→${holdingCur} with the file's own rate`)
      } else {
        notes.push(`cost is in ${cur.code} but the value is in ${holdingCur} - cost ignored`)
        avgCost = null
      }
    }

    let entry
    if (live) {
      const source = coinId ? 'coingecko' : 'yahoo'
      const providerId = coinId ?? ticker
      entry = { source, providerId, treatment: 'live', key: `${source}:${providerId}:${holdingCur}` }
    } else {
      const unitPrice = value > 0 ? value / qty : price > 0 ? price : null
      if (unitPrice == null) {
        skip(line, mode === 'snapshot' ? 'no value/price to snapshot' : 'no ticker and no value/price')
        continue
      }
      const why = unresolved[normName(name)] ?? null
      if (why) notes.push(`not matched to live data: ${why}`)
      entry = { source: 'manual', providerId: name, treatment: 'snapshot', key: `manual:${name}:${holdingCur}`, value: value > 0 ? value : unitPrice * qty, unresolved: why }
    }

    const prev = merged.get(entry.key)
    if (prev) {
      // Several lots of the same instrument: sum quantity, weight the cost.
      const q = prev.quantity + qty
      prev.avgCost = prev.avgCost != null && avgCost != null ? (prev.avgCost * prev.quantity + avgCost * qty) / q : null
      prev.quantity = q
      if (entry.value != null) prev.value = (prev.value ?? 0) + entry.value
      else if (value != null) prev.value = (prev.value ?? 0) + value
      prev.notes = [...new Set([...prev.notes, ...notes])]
    } else {
      merged.set(entry.key, {
        name,
        ticker: coinId ?? ticker ?? null,
        assetClass,
        currency: holdingCur,
        quantity: qty,
        avgCost,
        value: entry.treatment === 'snapshot' ? entry.value : value ?? null,
        valueCurrency: valueCur,
        treatment: entry.treatment,
        source: entry.source,
        providerId: entry.providerId,
        unresolved: entry.unresolved ?? null,
        notes,
      })
    }
    report.rowsKept++
  }

  const rows = [...merged.values()]
  if (!rows.length && !Object.keys(cashByCurrency).length) {
    return fail('No usable positions found after filtering.', { report })
  }

  // State-ready holdings (still passed through store/sanitize on the client).
  const holdings = rows.map((p) => {
    const h = { providerId: p.providerId, name: p.name, assetClass: p.assetClass, source: p.source, currency: p.currency, quantity: p.quantity }
    if (p.avgCost > 0) h.avgCost = p.avgCost
    if (p.unresolved) h.unresolved = p.unresolved
    if (p.source === 'manual') {
      h.manualPrice = p.value / p.quantity
      h.importedAt = now
    }
    return h
  })

  return { ok: true, mode, rows, holdings, cashByCurrency, report }
}

const NOTE_CLASSES = [
  ['crypto', /bitcoin|btc|ethereum|\beth\b|krypto|crypto|solana|ripple|\bxrp\b|coin/i],
  ['etf', /\betf|fond|indeks|index|investeringsforening/i],
  ['stock', /aktie|stock|equit/i],
  ['cash', /kontant|cash|likvid|\bbank/i],
]

const NOTE_SYMBOL = { '$': 'USD', '€': 'EUR', '£': 'GBP' }
const NORDIC_KR = ['DKK', 'SEK', 'NOK', 'ISK']

/**
 * Free-text fallback for a file that is not a table, e.g. "I have 8,250.40 USD in bitcoin" or "Jeg har 8250,40 kr i bitcoin".
 * Keeps ONLY "<amount> <currency> in/i/på <asset>" pairs -> a balance per asset class (cash in any currency). The rest of the
 * text is discarded. "kr" means the base currency when that is a krona/krone, else DKK; $ € £ are read as USD EUR GBP.
 * Non-cash amounts count only in the base currency (they are typed balances and are not converted).
 * @returns {object|null} a result shaped like parsePortfolioCsv's, or null if nothing matched
 */
export function parseValueNote(text, baseCurrency = 'USD') {
  const codes = CURRENCIES.join('|')
  const re = new RegExp(String.raw`(?:([$€£])\s*)?(\d[\d.,\s]*\d|\d)\s*(kr\.?|${codes}|[$€£])?\s+(?:i|på|in)\s+([a-zæøå]+(?:\s[a-zæøå]+)?)`, 'gi')
  const balancesBase = {}
  const cashByCurrency = {}
  let kept = 0
  for (const m of String(text ?? '').matchAll(re)) {
    const unit = (m[1] ?? m[3] ?? '').toUpperCase()
    if (!unit) continue
    const currency = NOTE_SYMBOL[unit] ?? (unit.startsWith('KR') ? (NORDIC_KR.includes(baseCurrency) ? baseCurrency : 'DKK') : unit)
    const amount = parseNumber(m[2], COMMA_DECIMAL.has(baseCurrency))
    const cls = NOTE_CLASSES.find(([, rx]) => rx.test(m[4]))?.[0]
    if (!(amount > 0) || !cls || !CURRENCIES.includes(currency)) continue
    if (cls === 'cash') cashByCurrency[currency] = (cashByCurrency[currency] ?? 0) + amount
    else if (currency === baseCurrency) balancesBase[cls] = (balancesBase[cls] ?? 0) + amount
    else continue
    kept++
  }
  if (!kept) return null
  return {
    ok: true,
    kind: 'note',
    mode: 'note',
    rows: [],
    holdings: [],
    cashByCurrency,
    balancesBase, // per asset class, in the base currency - applied as the portfolio's hand-typed balances
    report: {
      delimiter: '-',
      headerLine: 0,
      keptColumns: [],
      blockedColumns: [],
      ignoredColumns: [],
      rowsRead: 1,
      rowsKept: kept,
      skipped: [],
      redactedCells: 0,
      warnings: ['Not a table: read as a free-text note. Only the amount and asset type were kept (as a balance, not a position); the rest of the text was discarded.'],
    },
  }
}

function mapHeaders(cells) {
  const normed = cells.map(norm)
  const denied = []
  normed.forEach((h, i) => {
    if (h && DENY_HEADER.test(h)) denied.push(i)
  })
  const deniedSet = new Set(denied)
  const used = new Set()
  const claimed = new Map()
  // Alias priority beats column position: "Instrument" wins over a leftmost generic "Name".
  for (const field of FIELD_ORDER) {
    outer: for (const alias of FIELDS[field]) {
      for (let i = 0; i < normed.length; i++) {
        if (used.has(i) || deniedSet.has(i) || !normed[i] || NEVER_CLAIM.test(normed[i])) continue
        if (matchHeader(normed[i], alias)) {
          claimed.set(field, i)
          used.add(i)
          break outer
        }
      }
    }
  }
  // A gain column is only a fallback for a missing cost; when the file has a cost it is just noise.
  if (claimed.has('gain') && (claimed.has('cost') || claimed.has('costTotal'))) {
    used.delete(claimed.get('gain'))
    claimed.delete('gain')
  }
  const ignored = normed.map((_, i) => i).filter((i) => !used.has(i) && !deniedSet.has(i))
  return { claimed, denied, ignored }
}

export { norm as normalizeHeader }
