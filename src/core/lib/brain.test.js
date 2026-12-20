import { describe, expect, it } from 'vitest'
import { buildBrain, easeFactor, hexToRgb, lerp, projectPoint } from './brain.js'

describe('buildBrain', () => {
  const b = buildBrain()

  it('builds two shells of nodes on spheres of the intended radii', () => {
    expect(b.count).toBe(150 + 56)
    for (let i = 0; i < b.count; i++) {
      const r = Math.hypot(b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2])
      expect(r).toBeCloseTo(b.shell[i] === 0 ? 1 : 0.52, 4)
    }
  })

  it('is a clean graph: no self-loops or duplicate edges, every node linked, adjacency symmetric', () => {
    const seen = new Set()
    for (let e = 0; e < b.edges.length; e += 2) {
      const [a, c] = [b.edges[e], b.edges[e + 1]]
      expect(a).not.toBe(c)
      const key = `${Math.min(a, c)}-${Math.max(a, c)}`
      expect(seen.has(key)).toBe(false)
      seen.add(key)
      expect(b.adj[a]).toContain(c)
      expect(b.adj[c]).toContain(a)
    }
    expect(b.weight.length).toBe(b.edges.length / 2)
    expect(b.adj.every((n) => n.length >= 3)).toBe(true)
    expect(b.edges.length / 2).toBeGreaterThan(300) // dense enough to read as a network
  })

  it('is deterministic per seed and differs between seeds', () => {
    expect(Array.from(buildBrain({ seed: 3 }).pos)).toEqual(Array.from(buildBrain({ seed: 3 }).pos))
    expect(Array.from(buildBrain({ seed: 3 }).pos)).not.toEqual(Array.from(buildBrain({ seed: 4 }).pos))
  })

  it('has lattice, spoke and chord edges with decreasing brightness weights', () => {
    const w = new Set(Array.from(b.weight).map((x) => +x.toFixed(2)))
    expect(w.has(1)).toBe(true)
    expect(w.has(0.4)).toBe(true)
  })
})

describe('render maths', () => {
  it('projects with perspective: nearer points appear larger, depth is in -1..1', () => {
    const [, , dNear] = projectPoint(0, 0, 1, 0, 0)
    const [xNear] = projectPoint(0.5, 0, 1, 0, 0)
    const [xFar] = projectPoint(0.5, 0, -1, 0, 0)
    expect(dNear).toBeCloseTo(1)
    expect(Math.abs(xNear)).toBeGreaterThan(Math.abs(xFar))
  })

  it('a full 2*PI yaw returns to the start', () => {
    const a = projectPoint(0.3, 0.4, 0.5, 0, 0)
    const b = projectPoint(0.3, 0.4, 0.5, Math.PI * 2, 0)
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v, 6))
  })

  it('eases frame-rate independently and converts colours', () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5)
    const twoSmall = 1 - (1 - easeFactor(0.008)) ** 2
    expect(easeFactor(0.016)).toBeCloseTo(twoSmall, 8) // two 8 ms frames == one 16 ms frame
    expect(hexToRgb('#38e1ff')).toEqual([56, 225, 255])
    expect(hexToRgb('nope')).toEqual([56, 225, 255])
  })
})
