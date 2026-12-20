import { describe, expect, it } from 'vitest'
import { BROKER_LABEL, detectSource, filenameHint } from './detect.js'
import { runImport } from './pipeline.js'

const NORDNET = ['Navn\tValuta\tAntal\tGAK / gns. kurs\tI dag %\tSeneste kurs\tBelånings­vaerdi DKK\tVærdi DKK', 'Apple\tUSD\t6\t250,00\t1,1\t200,00\t9.000,00\t7.680,00'].join('\r\n')
const SAXO = ['Instrument,Symbol,Antal,Kostpris,Markedsværdi (DKK),Aktuel kurs,Valuta,Aktivklasse,Åbningskurs,Morningstar™', 'McD,MCD:xnys,8,301.40,"15.120,00",270.00,USD,Aktier,268,4'].join('\n')
const DANSKE = ['Værdipapir,Beholdning,Kurs,Val,Markedsværdi,%,G/T %,G/T DKK', 'Novonesis B,12,415,DKK,"4.980,00",5,1,10'].join('\n')

// Accounts as a user might have set them up. Nothing is built in: matching is by account name and file name.
const ACCOUNTS = [
  { id: 'danske', name: 'Danske Everyday', kind: 'bank' },
  { id: 'nordnet-savings', name: 'Nordnet Savings', kind: 'brokerage' },
  { id: 'nordnet-pension', name: 'Nordnet Pension', kind: 'brokerage' },
  { id: 'saxo', name: 'Saxo Trading', kind: 'brokerage' },
  { id: 'crypto', name: 'Crypto Exchange', kind: 'crypto' },
]
const ctx = { portfolios: ACCOUNTS, baseCurrency: 'DKK' }
const detect = (text, filename) => detectSource(text, filename, ctx)
const acct = (id) => ACCOUNTS.find((a) => a.id === id)

const utf16 = (s) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')])
const noNetwork = { verify: false, baseCurrency: 'DKK' }

describe('detectSource', () => {
  it('recognises the broker from headers alone and pre-selects the destination when unambiguous', () => {
    expect(detect(NORDNET)).toMatchObject({ broker: 'nordnet', suggested: null }) // several Nordnet accounts: user picks
    expect(detect(SAXO)).toMatchObject({ broker: 'saxo', suggested: 'saxo' })
    expect(detect(DANSKE)).toMatchObject({ broker: 'danske', suggested: 'danske' })
    expect(detect('Jeg har 8250,40 kr i bitcoin (den 3. marts)', 'bitcoin.txt')).toMatchObject({ broker: 'note', suggested: 'crypto' }) // the file name points at the crypto account
    expect(detect('a;b;c\n1;2;3')).toMatchObject({ broker: 'unknown', suggested: null })
    expect(BROKER_LABEL.nordnet).toMatch(/Nordnet/)
  })

  it('uses the file name to choose between accounts of the same broker, but never against the format', () => {
    expect(detect(NORDNET, 'nordnet-savings-2025.csv').suggested).toBe('nordnet-savings')
    expect(detect(NORDNET, 'Nordnet Pension.csv').suggested).toBe('nordnet-pension')
    expect(detect(SAXO, 'nordnet-savings.csv').suggested).toBe('saxo') // a Saxo file is never a Nordnet account
    expect(filenameHint('whatever.csv', ACCOUNTS)).toBeNull()
  })

  it('works for any accounts: names, not built-in ids, drive the guess; a single account is always the answer', () => {
    const mine = [{ id: 'brokerage', name: 'Fidelity', kind: 'brokerage' }, { id: 'ira', name: 'Roth IRA', kind: 'retirement' }]
    expect(detectSource(SAXO, 'roth-ira.csv', { portfolios: mine, baseCurrency: 'USD' }).suggested).toBe('ira')
    expect(detectSource(SAXO, 'export.csv', { portfolios: [mine[0]], baseCurrency: 'USD' }).suggested).toBe('brokerage')
    expect(detectSource(SAXO, 'export.csv', { portfolios: mine, baseCurrency: 'USD' }).suggested).toBeNull()
    expect(detectSource(SAXO, 'export.csv', { portfolios: [], baseCurrency: 'USD' }).suggested).toBeNull()
  })
})

describe('runImport (the shared pipeline)', () => {
  it('handles UTF-16 bytes from a real-world layout end to end', async () => {
    const r = await runImport({ bytes: utf16(NORDNET), portfolio: acct('nordnet-pension'), ...noNetwork })
    expect(r).toMatchObject({ ok: true, portfolioId: 'nordnet-pension', portfolioName: 'Nordnet Pension' })
    expect(r.rows[0]).toMatchObject({ name: 'Apple', treatment: 'snapshot', value: 7680, valueCurrency: 'DKK' })
  })

  it('accepts pasted text and rejects empty input, oversized input and a missing destination', async () => {
    expect((await runImport({ text: DANSKE, portfolio: acct('danske'), ...noNetwork })).ok).toBe(true)
    expect((await runImport({ bytes: new Uint8Array(0), portfolio: acct('danske') })).error).toMatch(/empty/)
    expect((await runImport({ bytes: new Uint8Array(3_000_000), portfolio: acct('danske') })).error).toMatch(/2 MB/)
    expect((await runImport({ text: DANSKE })).error).toMatch(/No destination/)
  })

  it('reads value columns without a currency in the USER\'s base currency', async () => {
    const csv = ['Name;Quantity;Value', 'Acme;2;500'].join('\n')
    const usd = await runImport({ text: csv, portfolio: { id: 'a', name: 'A' }, verify: false, baseCurrency: 'USD', mode: 'snapshot' })
    const eur = await runImport({ text: csv, portfolio: { id: 'a', name: 'A' }, verify: false, baseCurrency: 'EUR', mode: 'snapshot' })
    expect(usd.rows[0].valueCurrency).toBe('USD')
    expect(eur.rows[0].valueCurrency).toBe('EUR')
    expect(eur.report.warnings.join(' ')).toMatch(/assuming EUR/)
  })

  it('makes crypto accounts default to the crypto asset class', async () => {
    const csv = ['Name;Quantity;Value', 'Something;2;500'].join('\n')
    const r = await runImport({ text: csv, portfolio: { id: 'c', name: 'C', kind: 'crypto' }, verify: false, baseCurrency: 'USD', mode: 'snapshot' })
    expect(r.rows[0].assetClass).toBe('crypto')
  })

  it('downgrades tickers Yahoo cannot price to snapshots, using the injected fetch', async () => {
    const yahoo = async (url) => (url.includes('MCD') ? { ok: true, status: 200, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 250 } }] } }) } : { ok: false, status: 404 })
    const r = await runImport({ text: SAXO, portfolio: acct('saxo'), baseCurrency: 'DKK', fetchImpl: yahoo })
    expect(r.rows[0]).toMatchObject({ ticker: 'MCD', treatment: 'live' })
    const gone = await runImport({ text: SAXO, portfolio: acct('saxo'), baseCurrency: 'DKK', fetchImpl: async () => ({ ok: false, status: 404 }) })
    expect(gone.rows[0]).toMatchObject({ treatment: 'snapshot' })
  })
})
