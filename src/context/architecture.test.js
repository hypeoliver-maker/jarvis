import { afterAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Guards the context engine's boundary (HANDOFF/05 "Modules", a locked decision: "memory and context import only themselves and
// nothing from each other ... neither imports the kernel or a provider"). Mirrors src/kernel/architecture.test.js's own pattern and
// proof: the scan is run on deliberately broken sample files too, so a guard that finds nothing to flag cannot pass by accident.
//
// The rule is deliberately simple and absolute: a production file under src/context/ may import only its own siblings (a relative
// path that stays inside src/context/). That single rule is what both FORBIDS the prohibited things (src/memory/ implementation,
// src/kernel/, a provider under core/services/ai/, any bare package) and ALLOWS the intended public interface: the ContextSource port
// (src/context/sources.js) needs no import at all to be satisfied - a caller hands in any object shaped like it, structurally, so
// using it "by injection" always passes this guard with room to spare.

const CONTEXT = __dirname
const SRC = path.resolve(__dirname, '..')

const productionFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return productionFiles(p)
    return /\.(js|jsx|mjs)$/.test(e.name) && !/\.test\.js$/.test(e.name) ? [p] : []
  })

const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
// `from\s+` (at least one space) rather than `from\s*`: a real `import ... from '...'` always has a space there, but this module's own
// English stopword list (text.js) contains the literal string 'from' - immediately followed by its OWN closing quote - and `\s*` let
// that closing quote masquerade as the opening quote of an "import spec", flagging a false violation the first time this guard ran.
const importsOf = (text) => [...text.matchAll(/(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g)].map((m) => m[1])

function violations(dir) {
  const found = []
  for (const file of productionFiles(dir)) {
    const rel = path.relative(dir, file).split(path.sep).join('/')
    for (const spec of importsOf(code(readFileSync(file, 'utf8')))) {
      const inside = spec.startsWith('.') && path.resolve(path.dirname(file), spec).startsWith(dir + path.sep)
      if (!inside) found.push(`${rel}: imports "${spec}" (src/context/ imports only its own files - never src/memory/, src/kernel/, a provider, or a bare package)`)
    }
  }
  return found
}

describe('the context engine boundary', () => {
  it('imports only itself: nothing under src/context/ reaches into src/memory/, src/kernel/, a provider, or anything else outside', () => {
    expect(violations(CONTEXT)).toEqual([])
  })

  it('scans the whole module (a guard that finds nothing to scan must not pass)', () => {
    const names = productionFiles(CONTEXT).map((f) => path.basename(f))
    for (const expected of ['text.js', 'policy.js', 'retrieve.js', 'budget.js', 'manifest.js', 'sources.js', 'assemble.js']) expect(names).toContain(expected)
  })

  it('the ContextSource port (sources.js) needs no import to be defined - it is satisfied structurally, by injection, never by reaching into src/memory/', () => {
    expect(importsOf(code(readFileSync(path.join(CONTEXT, 'sources.js'), 'utf8')))).toEqual([])
  })

  it('is not wired into the app, memory, or the kernel yet: nothing outside src/context/ imports it (a later, separately gated phase changes this)', () => {
    // Resolved against each importing file's own directory, not a string match on the word "context": src/app/context/ already exists
    // (React Context providers - PortfolioContext.jsx, ViewContext.jsx, ...), unrelated to this module, and a substring check on the
    // path would flag every one of them.
    const outside = [path.join(SRC, 'app'), path.join(SRC, 'core'), path.join(SRC, 'kernel'), path.join(SRC, 'memory'), path.join(SRC, 'platform')]
    const hits = outside.flatMap((dir) =>
      productionFiles(dir)
        .filter((f) => importsOf(code(readFileSync(f, 'utf8'))).some((s) => s.startsWith('.') && path.resolve(path.dirname(f), s).startsWith(CONTEXT + path.sep)))
        .map((f) => path.relative(SRC, f)),
    )
    expect(hits).toEqual([])
  })
})

describe('the guard itself', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'context-guard-'))
  afterAll(() => rmSync(tmp, { recursive: true, force: true }))
  const scan = (files) => {
    const dir = mkdtempSync(path.join(tmp, 'case-'))
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
      writeFileSync(path.join(dir, name), text)
    }
    return violations(dir)
  }

  it('accepts a file that only imports its own siblings, however many', () => {
    expect(
      scan({
        'a.js': "import { b } from './b.js'\nimport { c } from './c.js'\nexport const a = b + c\n",
        'b.js': 'export const b = 1\n',
        'c.js': 'export const c = 2\n',
      }),
    ).toEqual([])
  })

  it('permits the ContextSource port used by injection: a plain parameter, no import, is never flagged', () => {
    expect(scan({ 'a.js': "export function run(source) { return source.items({ status: 'active' }).concat(source.namespaces()) }\n" })).toEqual([])
  })

  it.each([
    ['a memory implementation internal (the store)', "import { openMemoryStore } from '../memory/store.js'\n", /imports "\.\.\/memory\/store\.js"/],
    ['the memory composition root', "import { createMemory } from '../memory/service.js'\n", /imports "\.\.\/memory\/service\.js"/],
    ['a kernel file', "import { createKernel } from '../kernel/kernel.js'\n", /imports "\.\.\/kernel\/kernel\.js"/],
    ['a provider', "import { chat } from '../core/services/ai/ollama.js'\n", /imports "\.\.\/core\/services\/ai\/ollama\.js"/],
    ['a dynamic import of another layer', "const m = await import('../memory/state.js')\n", /imports "\.\.\/memory\/state\.js"/],
    ['a bare package', "import React from 'react'\n", /imports "react"/],
    ['a side-effect import with no binding', "import 'left-pad'\n", /imports "left-pad"/],
  ])('flags %s', (_label, text, pattern) => {
    const found = scan({ 'bad.js': text })
    expect(found.join('\n')).toMatch(pattern)
  })
})
