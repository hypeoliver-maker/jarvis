import { describe, expect, it } from 'vitest'
import { matchUpstream } from '../src/platform/routes.js'
import { checkRequest } from './httpPolicy.mjs'

describe('matchUpstream', () => {
  it('recognises every service and news feed JARVIS uses, and nothing else', () => {
    expect(matchUpstream('https://query1.finance.yahoo.com/v8/finance/chart/AAPL?interval=1d')).not.toBeNull()
    expect(matchUpstream('https://api.nasdaq.com/api/calendar/earnings?date=2026-09-22')).not.toBeNull()
    expect(matchUpstream('https://finnhub.io/api/v1/quote?symbol=AAPL')).not.toBeNull()
    expect(matchUpstream('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin')).not.toBeNull()
    expect(matchUpstream('https://api.frankfurter.dev/v1/latest?base=USD')).not.toBeNull()
    expect(matchUpstream('https://feeds.bbci.co.uk/news/world/rss.xml')).not.toBeNull()

    expect(matchUpstream('https://evil.example.com/v8/finance/chart/AAPL')).toBeNull()
    expect(matchUpstream('https://query1.finance.yahoo.com.evil.com/x')).toBeNull() // lookalike host
    expect(matchUpstream('http://query1.finance.yahoo.com/v8/finance/chart/AAPL')).toBeNull() // not https
    expect(matchUpstream('file:///C:/Windows/win.ini')).toBeNull()
    expect(matchUpstream('https://finnhub.io/admin')).toBeNull() // outside the service's path prefix
    expect(matchUpstream('https://feeds.bbci.co.uk/other.xml')).toBeNull() // a news host, but not one of our feed paths
    expect(matchUpstream('not a url')).toBeNull()
  })

  it('hands back the headers native code must add (Yahoo needs a User-Agent)', () => {
    expect(matchUpstream('https://query1.finance.yahoo.com/v8/finance/chart/AAPL').headers['User-Agent']).toMatch(/JARVIS/)
  })
})

describe('checkRequest', () => {
  const ok = { url: 'https://finnhub.io/api/v1/quote?symbol=AAPL', headers: { 'X-Finnhub-Token': 'abcdefghij12', Accept: 'application/json' } }

  it('lets a legitimate request through, keeping only allowed headers', () => {
    const r = checkRequest({ ...ok, headers: { ...ok.headers, Cookie: 'steal=me', Authorization: 'Bearer x', Host: 'evil.com' } })
    expect(r.ok).toBe(true)
    expect(Object.keys(r.headers).map((k) => k.toLowerCase()).sort()).toEqual(['accept', 'x-finnhub-token'].concat(r.headers['User-Agent'] ? ['user-agent'] : []).sort())
    expect(r.headers.Cookie).toBeUndefined()
  })

  it('refuses anything but GET, unknown hosts, and header injection', () => {
    expect(checkRequest({ ...ok, method: 'POST' })).toMatchObject({ ok: false })
    expect(checkRequest({ url: 'https://example.com/' })).toMatchObject({ ok: false })
    expect(checkRequest(undefined)).toMatchObject({ ok: false })
    const r = checkRequest({ ...ok, headers: { 'X-Finnhub-Token': 'abc\r\nX-Injected: 1' } })
    expect(r.ok).toBe(true)
    expect(r.headers['X-Finnhub-Token']).toBeUndefined()
  })

  it('the upstream\'s own required headers cannot be overridden by the renderer', () => {
    const r = checkRequest({ url: 'https://query1.finance.yahoo.com/v8/finance/chart/AAPL', headers: { 'User-Agent': 'x' } })
    expect(r.ok).toBe(true)
    expect(r.headers['User-Agent']).toMatch(/JARVIS/)
  })
})

describe('local Ollama', () => {
  const chat = 'http://127.0.0.1:11434/api/chat'
  const post = (over = {}) => ({ url: chat, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"model":"llama3"}', ...over })

  it('is reachable over plain http on loopback, on exactly two paths', () => {
    expect(matchUpstream(chat)).toMatchObject({ local: true })
    expect(matchUpstream('http://127.0.0.1:11434/api/tags')).toMatchObject({ local: true })
    for (const bad of ['http://127.0.0.1:11434/api/pull', 'http://127.0.0.1:11434/api/delete', 'http://127.0.0.1:11434/', 'http://127.0.0.1:9999/api/chat', 'http://evil.com/api/chat', 'https://127.0.0.1:11434/api/chat']) expect(matchUpstream(bad)).toBeNull()
  })

  it('accepts a POST with a JSON body, keeps content-type, and gets a long timeout', () => {
    const r = checkRequest(post())
    expect(r).toMatchObject({ ok: true, method: 'POST', body: '{"model":"llama3"}', headers: { 'Content-Type': 'application/json' } })
    expect(r.timeoutMs).toBeGreaterThan(60_000)
    expect(checkRequest({ url: 'https://finnhub.io/api/v1/quote?symbol=AAPL' }).timeoutMs).toBe(20_000)
  })

  it('refuses a POST without a body or with an oversized one, and every other method', () => {
    expect(checkRequest(post({ body: undefined }))).toMatchObject({ ok: false })
    expect(checkRequest(post({ body: 'x'.repeat(300_000) }))).toMatchObject({ ok: false })
    expect(checkRequest(post({ method: 'DELETE' }))).toMatchObject({ ok: false })
    expect(checkRequest(post({ url: 'http://127.0.0.1:11434/api/pull' }))).toMatchObject({ ok: false })
  })

  it('Yahoo\'s symbol search (name -> ticker) goes through the same GET allow-list as the price calls', () => {
    const r = checkRequest({ url: 'https://query1.finance.yahoo.com/v1/finance/search?q=Arista%20Networks&quotesCount=8&newsCount=0', headers: { 'User-Agent': 'x' } })
    expect(r).toMatchObject({ ok: true, method: 'GET' })
    expect(r.headers['User-Agent']).toMatch(/JARVIS/)
  })

  it('POST stays refused for every other service', () => {
    expect(checkRequest({ url: 'https://query1.finance.yahoo.com/v8/finance/chart/AAPL', method: 'POST', body: '{}' })).toMatchObject({ ok: false })
  })
})
