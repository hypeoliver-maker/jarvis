// Geometry of the AI "brain": a sphere of glowing network lines. Pure and deterministic (seeded), so it can be
// unit-tested; the canvas renderer lives in app/components/hud/BrainCanvas.jsx.
//
//   outer shell  ~150 nodes on a Fibonacci sphere, each linked to its nearest neighbours  -> the visible lattice
//   inner shell  ~56 nodes at half radius, same treatment                                  -> depth / a second layer
//   spokes       inner nodes tied to their nearest outer node                              -> radial structure
//   chords       a few long links through the volume                                       -> neuron-like complexity

const GOLDEN = Math.PI * (3 - Math.sqrt(5))

export function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shell(n, radius, phase, rand, jitter) {
  const pts = []
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n
    const r = Math.sqrt(Math.max(0, 1 - y * y))
    const th = i * GOLDEN + phase
    // tiny random nudge so the lattice does not look machine-perfect; renormalised to stay on the sphere
    let x = r * Math.cos(th) + (rand() - 0.5) * jitter
    let yy = y + (rand() - 0.5) * jitter
    let z = r * Math.sin(th) + (rand() - 0.5) * jitter
    const len = Math.hypot(x, yy, z) || 1
    x = (x / len) * radius
    yy = (yy / len) * radius
    z = (z / len) * radius
    pts.push([x, yy, z])
  }
  return pts
}

const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/**
 * @returns {{ count: number, pos: Float32Array, shell: Uint8Array, edges: Uint16Array, weight: Float32Array, adj: number[][] }}
 *   pos = xyz per node; edges = node index pairs; weight = per-edge brightness (1 lattice, lower for spokes/chords)
 */
export function buildBrain({ outer = 150, inner = 56, k = 3, chords = 22, seed = 7 } = {}) {
  const rand = mulberry32(seed)
  const nodes = [...shell(outer, 1, 0, rand, 0.05).map((p) => ({ p, s: 0 })), ...shell(inner, 0.52, 1.7, rand, 0.06).map((p) => ({ p, s: 1 }))]
  const N = nodes.length

  const seen = new Set()
  const edges = []
  const weight = []
  const link = (a, b, w) => {
    if (a === b) return
    const key = a < b ? a * N + b : b * N + a
    if (seen.has(key)) return
    seen.add(key)
    edges.push(a, b)
    weight.push(w)
  }

  // nearest neighbours within a shell
  for (let i = 0; i < N; i++) {
    const near = []
    for (let j = 0; j < N; j++) if (j !== i && nodes[j].s === nodes[i].s) near.push([dist2(nodes[i].p, nodes[j].p), j])
    near.sort((x, y) => x[0] - y[0])
    for (let m = 0; m < k; m++) link(i, near[m][1], nodes[i].s === 0 ? 1 : 0.85)
  }
  // spokes: inner -> nearest outer
  for (let i = outer; i < N; i++) {
    let best = -1
    let bd = Infinity
    for (let j = 0; j < outer; j++) {
      const d = dist2(nodes[i].p, nodes[j].p)
      if (d < bd) ((bd = d), (best = j))
    }
    if (rand() < 0.6) link(i, best, 0.55)
  }
  // chords: long links between outer nodes (angular distance ~0.9-1.6 rad), through the volume
  let guard = 0
  for (let c = 0; c < chords && guard < 5000; guard++) {
    const a = Math.floor(rand() * outer)
    const b = Math.floor(rand() * outer)
    const ang = Math.acos(Math.max(-1, Math.min(1, nodes[a].p[0] * nodes[b].p[0] + nodes[a].p[1] * nodes[b].p[1] + nodes[a].p[2] * nodes[b].p[2])))
    if (ang > 0.9 && ang < 1.6) {
      const before = edges.length
      link(a, b, 0.4)
      if (edges.length > before) c++
    }
  }

  const adj = Array.from({ length: N }, () => [])
  for (let e = 0; e < edges.length; e += 2) {
    adj[edges[e]].push(edges[e + 1])
    adj[edges[e + 1]].push(edges[e])
  }

  const pos = new Float32Array(N * 3)
  const sh = new Uint8Array(N)
  nodes.forEach((n, i) => {
    pos.set(n.p, i * 3)
    sh[i] = n.s
  })
  return { count: N, pos, shell: sh, edges: Uint16Array.from(edges), weight: Float32Array.from(weight), adj }
}

// ---- small maths used by the renderer (pure, tested) ----
export const lerp = (a, b, t) => a + (b - a) * t

/** Frame-rate independent easing factor: how far to move toward a target in `dt` seconds at `rate` (1/s). */
export const easeFactor = (dt, rate = 3) => 1 - Math.exp(-dt * rate)

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return [56, 225, 255]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Rotate (x,y,z) about Y by `yaw`, then about X by `tilt`; then perspective-project. Returns [sx, sy, depth(-1..1)] with sx/sy in unit-sphere units. */
export function projectPoint(x, y, z, yaw, tilt, focal = 3.2) {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const x1 = x * cy + z * sy
  const z1 = -x * sy + z * cy
  const ct = Math.cos(tilt)
  const st = Math.sin(tilt)
  const y2 = y * ct - z1 * st
  const z2 = y * st + z1 * ct
  const s = focal / (focal - z2)
  return [x1 * s, y2 * s, z2]
}
