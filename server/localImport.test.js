import { describe, expect, it } from 'vitest'
import { decodeCsv } from './localImport.js'
import { parsePortfolioCsv } from '../src/core/lib/portfolioCsv.js'

const utf16le = (s, bom = true) => Buffer.concat([bom ? Buffer.from([0xff, 0xfe]) : Buffer.alloc(0), Buffer.from(s, 'utf16le')])

// Nordnet-style tab-separated export (headers as seen in a real one; values invented).
const NORDNET = [
  'Navn\tValuta\tAntal\tGAK / gns. kurs\tI dag %\tSeneste kurs\tBelånings­værdi DKK\tVærdi DKK\tAfkast\tAfkast DKK',
  'NVIDIA\tUSD\t10\t90,00\t1,2\t200,00\t9.000,00\t12.800,00\t122,2\t7.040,00',
  'Novo Nordisk B\tDKK\t40\t520,50\t0,8\t281,55\t8.000,00\t11.262,00\t-45,9\t-9.558,00',
].join('\r\n')

describe('decodeCsv', () => {
  it('reads UTF-16 with a BOM (Nordnet), with and without BOM, plus UTF-8 and Windows-1252', () => {
    const text = 'Navn\tVærdi DKK\r\nNovo\t1'
    expect(decodeCsv(utf16le(text))).toBe(text)
    expect(decodeCsv(utf16le(text, false))).toBe(text)
    expect(decodeCsv(Buffer.from('﻿' + text, 'utf8'))).toBe(text)
    expect(decodeCsv(Buffer.from(text, 'utf8'))).toBe(text)
    expect(decodeCsv(Buffer.from(text, 'latin1'))).toBe(text) // æ as a single byte -> Windows-1252 fallback
  })
})

describe('Nordnet-style export end to end', () => {
  const r = parsePortfolioCsv(decodeCsv(utf16le(NORDNET)), { now: 1, baseCurrency: 'DKK' })

  it('uses "Værdi DKK", not the collateral column, and falls back to snapshots without tickers', () => {
    expect(r.ok).toBe(true)
    expect(r.report.delimiter).toBe('tab')
    expect(r.rows.map((x) => [x.name, x.treatment, x.value, x.valueCurrency])).toEqual([
      ['NVIDIA', 'snapshot', 12800, 'DKK'],
      ['Novo Nordisk B', 'snapshot', 11262, 'DKK'],
    ])
    expect(r.report.keptColumns.find((c) => c.field === 'cost').header).toMatch(/GAK/)
  })

  it('converts a USD cost to DKK using the rate implied by the file itself', () => {
    // implied rate = 12.800 / (10 x 200) = 6,4 -> 90 USD = 576 DKK per unit
    expect(r.rows[0].avgCost).toBeCloseTo(576)
    expect(r.rows[0].notes.join()).toMatch(/own rate/)
    expect(r.rows[1].avgCost).toBeCloseTo(520.5) // DKK instrument: no conversion
    expect(r.holdings[0]).toMatchObject({ source: 'manual', currency: 'DKK', manualPrice: 1280, avgCost: expect.closeTo(576) })
  })
})

// ---- ticker verification -------------------------------------------------------------------------
import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { listImportFiles, loadSanitized, sanitizeFile, verifyYahooTickers } from './localImport.js'

const SAXO_ACCOUNT = { id: 'saxo', name: 'Saxo Trading', kind: 'brokerage' }

const ok = (price) => ({ ok: true, status: 200, json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: price } }] } }) })
const yahoo = (map) => async (url) => {
  const sym = decodeURIComponent(url.split('/chart/')[1].split('?')[0])
  if (map[sym] === 'down') throw new Error('network')
  return map[sym] ? ok(map[sym]) : { ok: false, status: 404, json: async () => ({}) }
}

describe('verifyYahooTickers', () => {
  it('reports only definite "not found" as missing; network trouble is unverified, not wrong', async () => {
    const r = await verifyYahooTickers(['AAPL', 'EXIDX.CO', 'MCD'], { fetchImpl: yahoo({ AAPL: 200, MCD: 'down' }) })
    expect(r.missing).toEqual(['EXIDX.CO'])
    expect(r.failed).toBe(1)
  })
})

describe('import downgrades unpriceable tickers to snapshots', () => {
  const csv = ['Instrument,Symbol,Antal,Kostpris,Markedsværdi (DKK),Valuta', 'Apple,AAPL:xnas,10,150,"12.800,00",USD', 'Some Fund,EXIDX:xcse,120,95.50,"13.200,00",DKK'].join('\n')

  it('keeps priceable tickers live and falls back to the file value for the rest', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-'))
    const file = path.join(dir, 'saxo.csv')
    await writeFile(file, csv)
    const r = await sanitizeFile(file, SAXO_ACCOUNT, { baseCurrency: 'DKK', fetchImpl: yahoo({ AAPL: 200 }), now: 7 })
    expect(r.ok).toBe(true)
    expect(r.rows.map((x) => [x.ticker, x.treatment])).toEqual([['AAPL', 'live'], ['EXIDX.CO', 'snapshot']])
    expect(r.holdings[1]).toMatchObject({ source: 'manual', manualPrice: 13200 / 120, importedAt: 7 })
    expect(r.rows[1].notes.join()).toMatch(/no live price/)
  })

  it('does not downgrade anything when Yahoo is unreachable, but warns', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-'))
    const file = path.join(dir, 'saxo.csv')
    await writeFile(file, csv)
    const r = await sanitizeFile(file, SAXO_ACCOUNT, { baseCurrency: 'DKK', fetchImpl: yahoo({ AAPL: 'down', 'EXIDX.CO': 'down' }) })
    expect(r.rows.every((x) => x.treatment === 'live')).toBe(true)
    expect(r.report.warnings.join(' ')).toMatch(/could not be checked/)
  })
})

describe('data/ folder', () => {
  it('lists any .csv/.tsv/.txt file (not README or other types) and loads one only by its exact listed name', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-'))
    await writeFile(path.join(dir, 'My Broker 2026.csv'), 'Name;Quantity;Value\nApple;1;100')
    await writeFile(path.join(dir, 'notes.txt'), 'x')
    await writeFile(path.join(dir, 'README.md'), '# hi')
    await writeFile(path.join(dir, 'README.txt'), 'hi')
    await writeFile(path.join(dir, 'photo.png'), 'x')
    expect((await listImportFiles(dir)).map((f) => f.filename)).toEqual(['My Broker 2026.csv', 'notes.txt'])
    expect(await listImportFiles(path.join(dir, 'missing'))).toEqual([])

    const ok = await loadSanitized(dir, 'My Broker 2026.csv', { id: 'x', name: 'X', kind: 'other' }, { verify: false, mode: 'snapshot', baseCurrency: 'USD' })
    expect(ok).toMatchObject({ ok: true, portfolioId: 'x', filename: 'My Broker 2026.csv' })
    const escape = await loadSanitized(dir, '../secret.csv', { id: 'x' }, {})
    expect(escape).toMatchObject({ ok: false, error: expect.stringMatching(/not found/i) })
  })
})

// ---- the request handler shared by the dev server and the desktop app ----
import { handleLocalImport } from './localImportRoute.js'

describe('handleLocalImport (shared by Vite and the desktop app)', () => {
  it('lists files, serves one sanitized, and refuses non-GET, other hosts and bad input', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'jarvis-'))
    await writeFile(path.join(dir, 'broker.csv'), 'Name;Quantity;Value\nApple;1;100')
    const get = (url, over = {}) => handleLocalImport({ method: 'GET', host: 'localhost:5173', url, ...over }, dir)

    const list = await get('/')
    expect(list).toMatchObject({ status: 200, body: { ok: true, files: [{ filename: 'broker.csv' }] } })

    const file = await get('/file?name=broker.csv&portfolio=main&portfolioName=Main&kind=brokerage&currency=EUR&mode=snapshot')
    expect(file.status).toBe(200)
    expect(file.body).toMatchObject({ ok: true, portfolioId: 'main', rows: [{ name: 'Apple', valueCurrency: 'EUR' }] })

    expect((await get('/file?name=broker.csv')).status).toBe(400) // no portfolio
    expect((await get('/file?name=../x.csv&portfolio=main')).status).toBe(404) // not in the listing
    expect((await get('/nope')).status).toBe(404)
    expect((await get('/', { method: 'POST' })).status).toBe(405)
    expect((await get('/', { host: 'evil.example.com' })).status).toBe(403)
    expect((await get('/', { host: 'app', })).status).toBe(403) // the default check is localhost only ...
    const app = await handleLocalImport({ method: 'GET', host: 'app', url: '/' }, dir, { allowHost: (h) => h === 'app' }) // ... the desktop app passes its own
    expect(app.status).toBe(200)
  })
})
