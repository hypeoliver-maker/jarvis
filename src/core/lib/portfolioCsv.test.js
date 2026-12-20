import { describe, expect, it } from 'vitest'
import { detectDelimiter, normalizeTicker, parseCsv, parseNumber, parsePortfolioCsv, parseValueNote, scrubText } from './portfolioCsv.js'

// The fixtures below are Danish (DKK) exports, so DKK is the base currency unless a test says otherwise.
const parse = (text, opts = {}) => parsePortfolioCsv(text, { baseCurrency: 'DKK', ...opts })

// Every "personal" value below is invented. The point of the suite: none of it may appear in the output.
const PII = ['Test Person', '1234-5678901234', '010190-1234', 'DK5000400440116243', 'test.person@example.com', '12 34 56 78', 'Testvej 12']

const DANISH = [
  'Kontohaver;Kontonummer;CPR;Adresse;E-mail;Navn;Symbol;ISIN;Antal;GAV;Værdi (DKK);Valuta;Type',
  'Test Person;1234-5678901234;010190-1234;Testvej 12;test.person@example.com;Novo Nordisk B;NOVO B;DK0062498333;40;520,50;11.262,00;DKK;Aktie',
  'Test Person;1234-5678901234;010190-1234;Testvej 12;test.person@example.com;Vanguard FTSE All-World;VWCE.DE;IE00BK5BQT80;60;110,20;8.100,00;EUR;ETF',
  'Test Person;1234-5678901234;010190-1234;Testvej 12;test.person@example.com;Kontanter;;;;;5.000,00;DKK;Cash',
  'Test Person;1234-5678901234;010190-1234;Testvej 12;test.person@example.com;I alt;;;;;24.362,00;DKK;',
].join('\r\n')

const SAXO = [
  'Instrument,Symbol,Quantity,Average Price,Market Value,Currency,Asset Type,Account ID,Client Name',
  'Apple Inc,AAPL:xnas,10,150.25,"2,250.00",USD,Stock,987654321,Test Person',
  'Novo Nordisk B,NOVO-B:xcse,5,600,"1,500.00",DKK,Stock,987654321,Test Person',
  'Some Fund,SMF,3,100,300,XYZ,ETF,987654321,Test Person',
].join('\n')

describe('parseNumber', () => {
  it('handles Danish and English formats', () => {
    expect(parseNumber('1.234,56')).toBe(1234.56)
    expect(parseNumber('1,234.56', false)).toBe(1234.56)
    expect(parseNumber('520,50')).toBe(520.5)
    expect(parseNumber('1 234,00 kr')).toBe(1234)
    expect(parseNumber('(12,5)')).toBe(-12.5)
    expect(parseNumber('1.234.567')).toBe(1234567)
    expect(parseNumber('12 %')).toBe(12)
    expect(parseNumber('')).toBeNull()
    expect(parseNumber('n/a')).toBeNull()
  })
  it('resolves a lone three-digit separator by file style', () => {
    expect(parseNumber('1.234', true)).toBe(1234) // ';' Danish file: dot = thousands
    expect(parseNumber('1,234', true)).toBe(1.234) // ...comma = decimal
    expect(parseNumber('1.234', false)).toBe(1.234) // ',' English file: dot = decimal
    expect(parseNumber('1,234', false)).toBe(1234)
  })
})

describe('csv tokenising', () => {
  it('detects delimiters and respects quotes, escaped quotes and CRLF', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';')
    expect(detectDelimiter('a\tb\tc')).toBe('\t')
    expect(detectDelimiter('"a;b",c,d')).toBe(',')
    expect(parseCsv('a,"b,1","say ""hi"""\r\nx,y,z', ',')).toEqual([['a', 'b,1', 'say "hi"'], ['x', 'y', 'z']])
  })
})

describe('scrubText', () => {
  it('redacts CPR-, IBAN-, e-mail- and account-like patterns', () => {
    expect(scrubText('Konto 010190-1234').text).toBe('Konto [redacted]')
    expect(scrubText('DK5000400440116243').hits).toBe(1)
    expect(scrubText('a@b.dk x').text).toBe('[redacted] x')
    expect(scrubText('1234 5678901234').hits).toBeGreaterThan(0)
    expect(scrubText('Novo Nordisk B')).toEqual({ text: 'Novo Nordisk B', hits: 0 })
    expect(scrubText('DK0062498333').hits).toBe(0) // an ISIN is a security id, not personal
  })
})

describe('normalizeTicker', () => {
  it('maps exchanges and guesses suffixes from currency', () => {
    expect(normalizeTicker('AAPL:xnas')).toEqual({ ticker: 'AAPL', guessed: false })
    expect(normalizeTicker('NOVO-B:xcse').ticker).toBe('NOVO-B.CO')
    expect(normalizeTicker('NOVO B', { currency: 'DKK' })).toEqual({ ticker: 'NOVO-B.CO', guessed: true })
    expect(normalizeTicker('vwce', { exchange: 'Xetra' }).ticker).toBe('VWCE.DE')
    expect(normalizeTicker('NVDA', { currency: 'USD' }).ticker).toBe('NVDA')
    expect(normalizeTicker('bad ticker!!').ticker).toBeNull()
  })
})

describe('parsePortfolioCsv - privacy', () => {
  it('never lets personal values into the result, in any mode', () => {
    for (const mode of ['auto', 'snapshot']) {
      const r = parse(DANISH, { mode })
      const dump = JSON.stringify(r)
      for (const secret of PII) expect(dump, `${secret} leaked in ${mode} mode`).not.toContain(secret)
    }
    const saxo = JSON.stringify(parse(SAXO))
    for (const secret of ['987654321', 'Test Person']) expect(saxo).not.toContain(secret)
  })

  it('blocks personal columns by header and reports only header names', () => {
    const { report } = parse(DANISH)
    expect(report.blockedColumns).toEqual(expect.arrayContaining(['Kontohaver', 'Kontonummer', 'CPR', 'Adresse', 'E-mail']))
    expect(report.ignoredColumns).toContain('ISIN')
    expect(report.keptColumns.map((c) => c.field).sort()).toEqual(['cost', 'currency', 'name', 'quantity', 'ticker', 'type', 'value'])
    const saxo = parse(SAXO).report
    expect(saxo.blockedColumns).toEqual(expect.arrayContaining(['Account ID', 'Client Name']))
  })

  it('redacts personal data hiding in a kept text cell and skips the row if nothing usable remains', () => {
    const csv = ['Instrument;Antal;Værdi;Valuta', 'Konto 010190-1234;5;100;DKK', 'Novo Nordisk B;2;500;DKK'].join('\n')
    const r = parse(csv, { mode: 'snapshot' })
    expect(r.ok).toBe(true)
    expect(r.rows.map((x) => x.name)).toEqual(['Konto [redacted]', 'Novo Nordisk B'])
    expect(r.report.redactedCells).toBe(1)
    expect(JSON.stringify(r)).not.toContain('010190')
    const onlyPii = parse(['Instrument;Antal;Værdi', '010190-1234;5;100'].join('\n'))
    expect(onlyPii.ok).toBe(false)
  })

  it('warns when names come from a bare generic "Name" column', () => {
    const r = parse(['Name;Quantity;Value', 'Apple;1;100'].join('\n'), { mode: 'snapshot' })
    expect(r.report.warnings.join(' ')).toMatch(/generic column/)
  })

  it('prefers an "Instrument" column over a leftmost generic "Name"', () => {
    const r = parse(['Name;Instrument;Quantity;Value', 'Test Person;Apple Inc;1;100'].join('\n'), { mode: 'snapshot' })
    expect(r.rows[0].name).toBe('Apple Inc')
    expect(JSON.stringify(r)).not.toContain('Test Person')
  })
})

describe('parsePortfolioCsv - mapping', () => {
  it('maps a Danish export: live tickers, cost, cash, no totals row', () => {
    const r = parse(DANISH, { now: 1000 })
    expect(r.ok).toBe(true)
    expect(r.report.delimiter).toBe(';')
    expect(r.rows).toHaveLength(2)
    expect(r.rows[0]).toMatchObject({ name: 'Novo Nordisk B', ticker: 'NOVO-B.CO', assetClass: 'stock', currency: 'DKK', quantity: 40, avgCost: 520.5, value: 11262, treatment: 'live', source: 'yahoo' })
    expect(r.rows[0].notes.join()).toMatch(/guessed/)
    expect(r.rows[1]).toMatchObject({ ticker: 'VWCE.DE', assetClass: 'etf', currency: 'EUR', avgCost: 110.2 })
    expect(r.cashByCurrency).toEqual({ DKK: 5000 })
    expect(r.holdings[0]).toEqual({ providerId: 'NOVO-B.CO', name: 'Novo Nordisk B', assetClass: 'stock', source: 'yahoo', currency: 'DKK', quantity: 40, avgCost: 520.5 })
  })

  it('snapshot mode turns file values into manual prices stamped with the import time', () => {
    const r = parse(DANISH, { mode: 'snapshot', now: 1234 })
    expect(r.holdings[0]).toMatchObject({ source: 'manual', providerId: 'Novo Nordisk B', currency: 'DKK', quantity: 40, manualPrice: 11262 / 40, importedAt: 1234 })
    expect(r.rows.every((x) => x.treatment === 'snapshot')).toBe(true)
  })

  it('maps a Saxo-style English export incl. MIC tickers and drops unsupported currencies', () => {
    const r = parse(SAXO)
    expect(r.rows.map((x) => x.ticker)).toEqual(['AAPL', 'NOVO-B.CO'])
    expect(r.rows[0]).toMatchObject({ currency: 'USD', avgCost: 150.25, value: 2250 })
    expect(r.report.skipped).toEqual([{ line: 4, reason: 'unsupported currency XYZ' }])
  })

  it('finds the header below report preamble lines and tolerates a BOM', () => {
    const csv = '﻿Portfolio report;;;\nGenerated 2026-09-18;;;\n\nInstrument;Antal;Værdi;Valuta\nApple;2;400;USD'
    const r = parse(csv, { mode: 'snapshot' })
    expect(r.ok).toBe(true)
    expect(r.report.headerLine).toBe(4)
    expect(r.holdings[0].manualPrice).toBe(200)
  })

  it('uses total cost when that is what the file has, and ignores cost in another currency', () => {
    const total = parse(['Symbol;Antal;Anskaffelsessum;Valuta', 'NVDA;10;1.000,00;USD'].join('\n'))
    expect(total.rows[0].avgCost).toBe(100)
    const mismatch = parse(['Symbol;Antal;Anskaffelsessum DKK;Valuta', 'NVDA;10;6.400,00;USD'].join('\n'))
    expect(mismatch.rows[0].avgCost).toBeNull()
    expect(mismatch.rows[0].notes.join()).toMatch(/cost is in DKK/)
  })

  it('merges lots of the same instrument with a weighted cost', () => {
    const r = parse(['Symbol;Antal;GAV;Valuta', 'NVDA;10;100;USD', 'NVDA;30;200;USD'].join('\n'))
    expect(r.rows).toHaveLength(1)
    expect(r.rows[0]).toMatchObject({ quantity: 40, avgCost: 175 })
  })

  it('routes crypto to CoinGecko and defaults the class for a crypto exchange file', () => {
    const r = parse(['Asset;Amount;Value (DKK);Currency', 'BTC;0,15;70.000;DKK', 'FOO;5;100;DKK'].join('\n'), { defaultClass: 'crypto' })
    expect(r.rows[0]).toMatchObject({ source: 'coingecko', providerId: 'bitcoin', assetClass: 'crypto', quantity: 0.15, currency: 'DKK' })
    expect(r.rows[1]).toMatchObject({ treatment: 'snapshot', source: 'manual', assetClass: 'crypto', ticker: null }) // unknown coin, no ticker: keep the file's value
  })

  it('fails clearly, showing only scrubbed header names, when the columns are missing', () => {
    const r = parse('Foo;Bar;Konto 1234-5678901234\n1;2;3')
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/needed columns/)
    expect(JSON.stringify(r)).not.toContain('5678901234')
    expect(parse('').ok).toBe(false)
  })
})

describe('line numbers', () => {
  it('report physical file lines, counting blank lines and multi-line quoted cells', () => {
    const csv = 'Instrument;Antal;Værdi;Valuta\n\nApple;1;100;XYZ\n"Multi\nline";1;100;DKK\nBad;1;100;XXX'
    const r = parse(csv, { mode: 'snapshot' })
    expect(r.report.skipped).toEqual([{ line: 3, reason: 'unsupported currency XYZ' }, { line: 6, reason: 'unsupported currency XXX' }])
  })
})

describe('real-world layouts (invented values)', () => {
  it('Danske-style: currency column "Val", value in DKK for a USD share, cost derived from the G/T DKK column', () => {
    const csv = [
      'Værdipapir,Beholdning,Kurs,Val,Markedsværdi,%,G/T %,G/T DKK',
      'Alphabet A,10,250.00,USD,"16.000,00",30,25,"3.200,00"',
      'Jyske Bank,56,375.00,DKK,"21.000,00",40,-10,"-2.333,33"',
    ].join('\n')
    const r = parse(csv, { mode: 'auto' })
    expect(r.ok).toBe(true)
    expect(r.report.warnings.join(' ')).not.toMatch(/No currency found/)
    // Alphabet: 10 x 250 USD = 2 500 USD, but the value is 16 000 -> the value is in DKK (ratio 6,4), not USD.
    expect(r.rows[0]).toMatchObject({ name: 'Alphabet A', currency: 'DKK', valueCurrency: 'DKK', value: 16000, treatment: 'snapshot' })
    expect(r.rows[0].avgCost).toBeCloseTo((16000 - 3200) / 10) // cost = value - gain
    expect(r.rows[1].avgCost).toBeCloseTo((21000 + 2333.33) / 56)
    expect(r.holdings[0].manualPrice).toBe(1600)
  })

  it('treats a value equal to quantity x price as being in the row currency', () => {
    const r = parse(['Instrument;Antal;Kurs;Valuta;Værdi'].concat('Apple;10;200;USD;2.000').join('\n'), { mode: 'snapshot' })
    expect(r.rows[0]).toMatchObject({ currency: 'USD', valueCurrency: 'USD', value: 2000 })
  })

  it('Saxo-style: strips a trailing "null" from names and blocks the account column', () => {
    const csv = [
      'Instrument,Symbol,Antal,Kostpris,Markedsværdi (DKK),Aktuel kurs,Valuta,Aktivklasse,Konto',
      "McDonald's Corp. null,MCD:xnys,11,288.72,\"17.777,00\",250.00,USD,Aktier,12345678",
    ].join('\n')
    const r = parse(csv)
    expect(r.rows[0]).toMatchObject({ name: "McDonald's Corp.", ticker: 'MCD', treatment: 'live', avgCost: 288.72 })
    expect(r.report.blockedColumns).toContain('Konto')
    expect(JSON.stringify(r)).not.toContain('12345678')
  })

  it('London pence: a GBP cost that is 100x too big is converted, using the file\'s own numbers', () => {
    const csv = ['Instrument,Symbol,Antal,Kostpris,Markedsværdi (DKK),Aktuel kurs,Valuta', 'BAT plc,BATS:xlon,25,4210.36,"8.120,00",3890.00,GBP'].join('\n')
    const r = parse(csv)
    expect(r.rows[0]).toMatchObject({ ticker: 'BATS.L', treatment: 'live', currency: 'GBP' })
    expect(r.rows[0].avgCost).toBeCloseTo(42.1036)
    expect(r.rows[0].notes.join()).toMatch(/pence/)
    // a normal pound price is left alone
    const ok = parse(['Instrument,Symbol,Antal,Kostpris,Markedsværdi (DKK),Aktuel kurs,Valuta', 'BAT plc,BATS:xlon,25,42.10,"8.120,00",38.90,GBP'].join('\n'))
    expect(ok.rows[0].avgCost).toBeCloseTo(42.1)
  })

  it('falls back to the file value for tickers the caller could not price', () => {
    const csv = ['Instrument,Symbol,Antal,Markedsværdi (DKK),Valuta', 'Some Fund,EXIDX:xcse,120,"13.200,00",DKK'].join('\n')
    const r = parse(csv, { snapshotTickers: ['EXIDX.CO'], now: 5 })
    expect(r.rows[0]).toMatchObject({ ticker: 'EXIDX.CO', treatment: 'snapshot' })
    expect(r.rows[0].notes.join()).toMatch(/no live price/)
    expect(r.holdings[0]).toMatchObject({ source: 'manual', manualPrice: 13200 / 120, importedAt: 5 })
  })
})

describe('free-text note (parseValueNote)', () => {
  it('turns "Jeg har 8250,40 kr i bitcoin ..." into a crypto balance and discards the rest', () => {
    const text = 'Jeg har 8250,40 kr i bitcoin (den 3. marts 2026 klokken 9 dansk tid)'
    const r = parse(text)
    expect(r).toMatchObject({ ok: true, kind: 'note', holdings: [], balancesBase: { crypto: 8250.4 } })
    expect(JSON.stringify(r)).not.toMatch(/september|klokken/)
  })
  it('understands cash, several assets and Danish thousands separators; ignores unknown assets', () => {
    const r = parseValueNote('Jeg har 10.000 kr i aktier og 2.500,50 DKK i kontanter og 99 kr i guld', 'DKK')
    expect(r.balancesBase).toEqual({ stock: 10000 })
    expect(r.cashByCurrency).toEqual({ DKK: 2500.5 })
    expect(parseValueNote('bare tekst uden beløb', 'DKK')).toBeNull()
  })
  it('is currency-neutral: symbols and codes, cash in any currency, typed balances only in the base currency', () => {
    const r = parseValueNote('I hold $2,500.50 in cash, 10,000 USD in stocks and 500 EUR in bitcoin', 'USD')
    expect(r.balancesBase).toEqual({ stock: 10000 })
    expect(r.cashByCurrency).toEqual({ USD: 2500.5 })
    expect(parseValueNote('I have 300 EUR in cash', 'USD').cashByCurrency).toEqual({ EUR: 300 })
    expect(parseValueNote('8250,40 kr i bitcoin', 'SEK').balancesBase).toEqual({ crypto: 8250.4 }) // "kr" = the base krona
  })
})
