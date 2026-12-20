import { describe, expect, it } from 'vitest'
import { assertContextSource } from './sources.js'

// The ContextSource port (Phase 3.4, HANDOFF/05: "context defines a ContextSource port that memory satisfies structurally"). No file
// under src/context/ imports src/memory/ to get this shape - a caller (a test, or later src/assistant/) hands in ANY object with these
// two read-only methods, and src/memory/service.js's `source` object happens to be one such object (extended in 3.4 to expose them
// alongside its original search()/standing() convenience, without changing either).

const fakeSource = () => ({ items: () => [], namespaces: () => [] })

describe('assertContextSource: a defensive shape check at the boundary, mirroring src/kernel/model.js\'s assertProvider style', () => {
  it('accepts anything with items() and namespaces() functions, whatever else it also has', () => {
    expect(() => assertContextSource(fakeSource())).not.toThrow()
    expect(() => assertContextSource({ items: () => [], namespaces: () => [], search: () => [], standing: () => [] })).not.toThrow()
  })

  it('refuses an object missing either method, or missing both', () => {
    expect(() => assertContextSource({ namespaces: () => [] })).toThrow(TypeError)
    expect(() => assertContextSource({ items: () => [] })).toThrow(TypeError)
    expect(() => assertContextSource({})).toThrow(TypeError)
  })

  it('refuses null, undefined, and a non-object', () => {
    expect(() => assertContextSource(null)).toThrow(TypeError)
    expect(() => assertContextSource(undefined)).toThrow(TypeError)
    expect(() => assertContextSource('not a source')).toThrow(TypeError)
  })

  it('refuses something whose items/namespaces are not functions', () => {
    expect(() => assertContextSource({ items: [], namespaces: () => [] })).toThrow(TypeError)
  })
})
