import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// Guards the kernel's boundary (HANDOFF/05, Kernel Decision #3): it imports only itself, touches no storage, DOM, network or process,
// names no vendor or service, lets only the action gate reach a tool handler, and (in Phase 1) is not wired into the app yet.
// The scan is proven to have teeth by running it on deliberately broken sample files, so a guard that scans nothing cannot pass.

const KERNEL = __dirname
const SRC = path.resolve(__dirname, '..')
const ROOT = path.resolve(SRC, '..')

const productionFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return productionFiles(p)
    return /\.(js|jsx|mjs)$/.test(e.name) && !/\.test\.js$/.test(e.name) ? [p] : []
  })

// Comments may legitimately mention forbidden things in the app's own guards; here vendor names are checked on the RAW text, the rest on code only.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
const importsOf = (text) => [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)].map((m) => m[1])

const FORBIDDEN = [
  ['browser storage', /\b(localStorage|sessionStorage|indexedDB)\b/],
  ['window/document/navigator', /\b(window|document|navigator)\s*\./],
  ['network access', /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/],
  ['process / files / shell', /\bprocess\.(env|argv|exit|cwd)|\brequire\s*\(|child_process|node:/],
  ['dynamic code', /\beval\s*\(|new\s+Function\b/],
]
// The kernel names no vendor, service or person: those are data that adapters and capabilities bring (and the template rule bans DKK / da-DK).
const VENDORS = /discord|gmail|google|tradingview|ollama|gpt-oss|gptoss|openai|chatgpt|gemini|anthropic|claude|llama|whisper|yahoo|finnhub|coingecko|\bpeter\b|DKK|da-DK/i
const HANDLER_OWNERS = ['gate.js', 'registry.js']

function violations(dir) {
  const found = []
  for (const file of productionFiles(dir)) {
    const rel = path.relative(dir, file).split(path.sep).join('/')
    const raw = readFileSync(file, 'utf8')
    const text = code(raw)
    for (const spec of importsOf(text)) {
      const inside = spec.startsWith('.') && path.resolve(path.dirname(file), spec).startsWith(dir + path.sep)
      if (!inside) found.push(`${rel}: imports "${spec}" (the kernel imports only its own files)`)
    }
    for (const [name, re] of FORBIDDEN) if (re.test(text)) found.push(`${rel}: ${name}`)
    if (VENDORS.test(raw)) found.push(`${rel}: names a vendor, service or person (${raw.match(VENDORS)[0]})`)
    if (!HANDLER_OWNERS.includes(rel) && /\bhandlerOf\b/.test(text)) found.push(`${rel}: reaches for handlerOf (only gate.js may run a handler)`)
  }
  return found
}

describe('the kernel boundary', () => {
  it('imports only itself, touches no storage/DOM/network/process, names no vendor and lets only the gate reach a handler', () => {
    expect(violations(KERNEL)).toEqual([])
  })

  it('scans the whole kernel (a guard that finds nothing to scan must not pass)', () => {
    const names = productionFiles(KERNEL).map((f) => path.basename(f))
    for (const expected of ['authority.js', 'events.js', 'gate.js', 'index.js', 'kernel.js', 'loop.js', 'model.js', 'permissions.js', 'registry.js', 'schema.js']) expect(names).toContain(expected)
  })

  it('is not wired into the app yet: nothing outside src/kernel imports it (a later phase changes this deliberately)', () => {
    const outside = [path.join(SRC, 'app'), path.join(SRC, 'core'), path.join(SRC, 'platform'), path.join(ROOT, 'electron'), path.join(ROOT, 'server')].filter(existsSync)
    const hits = outside.flatMap((dir) => productionFiles(dir).filter((f) => importsOf(code(readFileSync(f, 'utf8'))).some((s) => /(^|\/)kernel(\/|$)/.test(s))).map((f) => path.relative(ROOT, f)))
    expect(hits).toEqual([])
  })
})

describe('the guard itself', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'kernel-guard-'))
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))
  const scan = (files) => {
    const dir = mkdtempSync(path.join(tmp, 'case-'))
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      writeFileSync(path.join(dir, name), text)
    }
    return violations(dir)
  }

  it('accepts a clean kernel file', () => {
    expect(scan({ 'a.js': "import { b } from './b.js'\nexport const a = b\n", 'b.js': 'export const b = 1\n' })).toEqual([])
  })

  it.each([
    ['a bare import', "import React from 'react'\n", /imports "react"/],
    ['an import that leaves the kernel', "import { x } from '../core/x.js'\n", /imports "\.\.\/core\/x\.js"/],
    ['a dynamic import of another layer', "const m = await import('../app/thing.js')\n", /imports "\.\.\/app\/thing\.js"/],
    ['a side-effect import', "import 'left-pad'\n", /imports "left-pad"/],
    ['browser storage', "export const s = localStorage.getItem('k')\n", /browser storage/],
    ['the DOM', 'export const w = window.innerWidth\n', /window\/document/],
    ['a network call', "export const r = () => fetch('https://x.test')\n", /network access/],
    ['reading the process environment', 'export const e = process.env.HOME\n', /process/],
    ['eval', "export const v = () => eval('1')\n", /dynamic code/],
    ['a vendor name in a comment', '// wraps the Ollama client\nexport const a = 1\n', /names a vendor/],
    ['a service name in code', "export const S = 'discord'\n", /names a vendor/],
    ['a person from the design brief', "export const P = 'Peter'\n", /names a vendor/],
    ['handler access outside the gate', "import { handlerOf } from './registry.js'\nexport const h = handlerOf\n", /handlerOf/],
  ])('flags %s', (_label, text, pattern) => {
    const found = scan({ 'registry.js': 'export const handlerOf = () => 1\n', 'bad.js': text })
    expect(found.join('\n')).toMatch(pattern)
  })

  it('lets the gate and the registry use handlerOf', () => {
    expect(scan({ 'registry.js': 'export const handlerOf = () => 1\n', 'gate.js': "import { handlerOf } from './registry.js'\nexport const g = handlerOf\n" })).toEqual([])
  })
})
