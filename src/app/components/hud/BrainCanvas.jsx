import { useEffect, useRef } from 'react'
import { buildBrain, easeFactor, hexToRgb, lerp, mulberry32, projectPoint } from '../../../core/lib/brain.js'

// The AI brain: a rotating sphere of glowing blue network lines with data pulses travelling along them.
// Canvas 2D, additive blending for the glow, perspective projection with depth-based brightness.
// Everything is driven by the app's real state (see useCoreState): it spins faster and fires more pulses while
// data is being fetched, floods with pulses and a scan band while analysing, flickers amber on an alert and dims offline.

const BRAIN = buildBrain() // geometry is deterministic and built once
const N = BRAIN.count
const TAU = Math.PI * 2
const FOCAL = 3.2
const NEAR = FOCAL / (FOCAL - 1) // largest perspective scale (front of the sphere)

// Per-state targets. Values are eased toward, so a state change morphs instead of snapping.
const PARAMS = {
  idle: { spin: 0.1, pulses: 9, speed: 0.55, breathe: 0.9, band: 0, flicker: 0, dim: 1 },
  scanning: { spin: 0.24, pulses: 32, speed: 1.15, breathe: 1.8, band: 0.7, flicker: 0, dim: 1 },
  thinking: { spin: 0.34, pulses: 52, speed: 1.8, breathe: 2.8, band: 1, flicker: 0, dim: 1 },
  alert: { spin: 0.05, pulses: 6, speed: 0.7, breathe: 3.4, band: 0, flicker: 0.6, dim: 0.9 },
  offline: { spin: 0.015, pulses: 0, speed: 0.3, breathe: 0.4, band: 0, flicker: 0, dim: 0.32 },
}

const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a.toFixed(3)})`
const mixWhite = (c, k) => [c[0] + (255 - c[0]) * k, c[1] + (255 - c[1]) * k, c[2] + (255 - c[2]) * k]

export function makeSim(mode, c1, c2) {
  return {
    p: { ...(PARAMS[mode] ?? PARAMS.idle) },
    c1: hexToRgb(c1),
    c2: hexToRgb(c2),
    yaw: 0.6,
    yawOffset: 0,
    yawOffsetTarget: 0,
    tilt: 0.38,
    tiltTarget: 0.38,
    t: 0,
    pulses: [],
    rand: mulberry32(11),
    sx: new Float32Array(N),
    sy: new Float32Array(N),
    sd: new Float32Array(N),
    da: new Float32Array(N),
    flash: new Float32Array(N),
  }
}

function spawnPulse(sim) {
  const a = Math.floor(sim.rand() * N)
  const nb = BRAIN.adj[a]
  return { a, b: nb[Math.floor(sim.rand() * nb.length)], from: -1, t: sim.rand() * 0.6, spd: 0.75 + sim.rand() * 0.6, alt: sim.rand() < 0.28 }
}

export function draw(canvas, sim, live, dt) {
  const ctx = canvas.getContext('2d')
  const W = canvas.width
  const H = canvas.height
  // clientWidth is 0 while the canvas is hidden / not laid out; W / 0 = Infinity would reach createRadialGradient.
  if (!W || !H || !canvas.clientWidth) return
  const dpr = W / canvas.clientWidth
  const { mode, c1, c2, progress } = live

  // ---- ease state toward the target for the current mode ----
  const target = PARAMS[mode] ?? PARAMS.idle
  const k = easeFactor(dt, 2.6)
  for (const key of Object.keys(target)) sim.p[key] = lerp(sim.p[key], target[key], k)
  const tc1 = hexToRgb(c1)
  const tc2 = hexToRgb(c2)
  for (let i = 0; i < 3; i++) {
    sim.c1[i] = lerp(sim.c1[i], tc1[i], k)
    sim.c2[i] = lerp(sim.c2[i], tc2[i], k)
  }
  sim.t += dt
  sim.yaw += sim.p.spin * dt
  sim.tilt = lerp(sim.tilt, sim.tiltTarget, easeFactor(dt, 4))
  sim.yawOffset = lerp(sim.yawOffset, sim.yawOffsetTarget, easeFactor(dt, 4))
  const { p, t } = sim

  // ---- layout: sphere centred above the status text, ring hugging it ----
  const bottomPad = 36 * dpr
  const topPad = 3 * dpr
  const cx = W / 2
  const cy = topPad + (H - bottomPad - topPad) / 2
  const R = Math.min(W / 2, (H - bottomPad - topPad) / 2) * 0.9
  const unit = R / NEAR
  const flick = 1 - p.flicker * (sim.rand() < 0.16 ? sim.rand() * 0.75 : 0)
  const bandY = Math.sin(t * 0.85) * 0.95

  // ---- project every node ----
  const yaw = sim.yaw + sim.yawOffset
  for (let i = 0; i < N; i++) {
    const wob = 1 + 0.014 * Math.sin(t * 1.3 * (0.6 + p.breathe * 0.25) + i * 0.7)
    const [x, y, d] = projectPoint(BRAIN.pos[i * 3] * wob, BRAIN.pos[i * 3 + 1] * wob, BRAIN.pos[i * 3 + 2] * wob, yaw, sim.tilt, FOCAL)
    sim.sx[i] = cx + x * unit
    sim.sy[i] = cy + y * unit
    sim.sd[i] = d
    // The breathing wobble can push a node a hair past the unit sphere (depth < -1): clamp, or pow() of a negative gives NaN.
    sim.da[i] = 0.16 + 0.84 * Math.pow(Math.min(1, Math.max(0, (d + 1) / 2)), 1.35)
    sim.flash[i] = Math.max(0, sim.flash[i] - dt * 2.6)
  }
  const bandBoost = (sy) => 1 + p.band * 1.6 * Math.exp(-(((sy - cy) / R - bandY) ** 2) / 0.02)

  ctx.clearRect(0, 0, W, H)
  ctx.globalCompositeOperation = 'lighter'

  // ---- halo + volumetric core glow ----
  const halo = ctx.createRadialGradient(cx, cy, R * 0.55, cx, cy, R * 1.3)
  halo.addColorStop(0, rgba(sim.c1, 0.0))
  halo.addColorStop(0.62, rgba(sim.c1, 0.075 * p.dim * flick))
  halo.addColorStop(1, rgba(sim.c1, 0))
  ctx.fillStyle = halo
  ctx.fillRect(cx - R * 1.3, cy - R * 1.3, R * 2.6, R * 2.6) // the gradient is zero outside 1.3R: no need to fill (and blend) the whole canvas
  const breathe = 0.5 + 0.5 * Math.sin(t * p.breathe)
  const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.55)
  core.addColorStop(0, rgba(mixWhite(sim.c1, 0.5), (0.34 + 0.22 * breathe) * p.dim))
  core.addColorStop(0.35, rgba(sim.c2, (0.14 + 0.1 * breathe) * p.dim))
  core.addColorStop(1, rgba(sim.c1, 0))
  ctx.fillStyle = core
  ctx.fillRect(cx - R * 0.55, cy - R * 0.55, R * 1.1, R * 1.1)

  // ---- network lines ----
  ctx.lineCap = 'round'
  for (let e = 0, m = 0; e < BRAIN.edges.length; e += 2, m++) {
    const a = BRAIN.edges[e]
    const b = BRAIN.edges[e + 1]
    const depth = (sim.da[a] + sim.da[b]) * 0.5
    const my = (sim.sy[a] + sim.sy[b]) * 0.5
    const alpha = BRAIN.weight[m] * 0.8 * depth * bandBoost(my) * p.dim * flick
    if (alpha < 0.018) continue
    ctx.strokeStyle = rgba(sim.c1, Math.min(0.95, alpha))
    ctx.lineWidth = (0.6 + 1.0 * depth) * dpr
    ctx.beginPath()
    ctx.moveTo(sim.sx[a], sim.sy[a])
    ctx.lineTo(sim.sx[b], sim.sy[b])
    ctx.stroke()
  }

  // ---- nodes (brighter and larger toward the viewer; flash when a pulse arrives) ----
  const nodeCol = mixWhite(sim.c1, 0.45)
  for (let i = 0; i < N; i++) {
    const d = sim.da[i]
    const f = sim.flash[i]
    const boost = bandBoost(sim.sy[i])
    const r = ((BRAIN.shell[i] ? 0.55 : 0.7) + 1.15 * d + f * 2.2) * dpr
    const a = Math.min(1, (0.3 + 0.7 * d) * boost * p.dim * flick + f)
    if (d > 0.55 || f > 0.05) {
      ctx.fillStyle = rgba(sim.c1, 0.07 * a + 0.35 * f)
      ctx.beginPath()
      ctx.arc(sim.sx[i], sim.sy[i], r * 3.4, 0, TAU)
      ctx.fill()
    }
    ctx.fillStyle = rgba(f > 0.1 ? mixWhite(sim.c2, 0.6) : nodeCol, a)
    ctx.beginPath()
    ctx.arc(sim.sx[i], sim.sy[i], r, 0, TAU)
    ctx.fill()
  }

  // ---- data pulses travelling node to node ----
  const want = Math.round(p.pulses)
  while (sim.pulses.length < want) sim.pulses.push(spawnPulse(sim))
  for (let i = sim.pulses.length - 1; i >= 0; i--) {
    const q = sim.pulses[i]
    q.t += dt * p.speed * q.spd
    while (q.t >= 1) {
      q.t -= 1
      sim.flash[q.b] = 1
      if (sim.pulses.length > want) {
        sim.pulses.splice(i, 1)
        break
      }
      const next = BRAIN.adj[q.b].filter((n) => n !== q.a)
      q.a = q.b
      q.b = (next.length ? next : BRAIN.adj[q.a])[Math.floor(sim.rand() * (next.length || BRAIN.adj[q.a].length))]
    }
    if (!sim.pulses[i] || sim.pulses[i] !== q) continue
    const x = lerp(sim.sx[q.a], sim.sx[q.b], q.t)
    const y = lerp(sim.sy[q.a], sim.sy[q.b], q.t)
    const d = lerp(sim.da[q.a], sim.da[q.b], q.t)
    const tail = Math.max(0, q.t - 0.34)
    const tx = lerp(sim.sx[q.a], sim.sx[q.b], tail)
    const ty = lerp(sim.sy[q.a], sim.sy[q.b], tail)
    const col = q.alt ? sim.c2 : mixWhite(sim.c1, 0.35)
    const grad = ctx.createLinearGradient(tx, ty, x, y)
    grad.addColorStop(0, rgba(col, 0))
    grad.addColorStop(1, rgba(col, 0.85 * d * p.dim))
    ctx.strokeStyle = grad
    ctx.lineWidth = (1 + 1.5 * d) * dpr
    ctx.beginPath()
    ctx.moveTo(tx, ty)
    ctx.lineTo(x, y)
    ctx.stroke()
    ctx.fillStyle = rgba(mixWhite(col, 0.7), Math.min(1, 0.95 * d * p.dim))
    ctx.beginPath()
    ctx.arc(x, y, (1.3 + 1.7 * d) * dpr, 0, TAU)
    ctx.fill()
  }

  // ---- shockwave while analysing ----
  if (p.band > 0.5) {
    const ring = (t * 0.7) % 1
    ctx.strokeStyle = rgba(sim.c2, (1 - ring) * 0.3 * p.band)
    ctx.lineWidth = 1.4 * dpr
    ctx.beginPath()
    ctx.arc(cx, cy, R * (0.15 + ring * 0.95), 0, TAU)
    ctx.stroke()
  }

  // ---- real countdown to the next price refresh, as a thin ring ----
  ctx.lineWidth = 1.2 * dpr
  ctx.strokeStyle = rgba(sim.c1, 0.14)
  ctx.beginPath()
  ctx.arc(cx, cy, R * 1.09, 0, TAU)
  ctx.stroke()
  if (progress > 0) {
    const end = -Math.PI / 2 + progress * TAU
    ctx.strokeStyle = rgba(mixWhite(sim.c1, 0.25), 0.85)
    ctx.lineWidth = 2.2 * dpr
    ctx.beginPath()
    ctx.arc(cx, cy, R * 1.09, -Math.PI / 2, end)
    ctx.stroke()
    ctx.fillStyle = rgba(mixWhite(sim.c1, 0.6), 0.95)
    ctx.beginPath()
    ctx.arc(cx + Math.cos(end) * R * 1.09, cy + Math.sin(end) * R * 1.09, 2.4 * dpr, 0, TAU)
    ctx.fill()
  }
  ctx.globalCompositeOperation = 'source-over'
}

// `progressAt(nowMs) -> 0..1` (optional) is sampled every frame so the countdown ring sweeps continuously instead of
// stepping once per second with the clock; `progress` is the fallback (and what the static frame uses).
export default function BrainCanvas({ mode, c1, c2, progress, progressAt, animate = true }) {
  const canvasRef = useRef(null)
  const live = useRef({ mode, c1, c2, progress })
  live.current = { mode, c1, c2, progress }
  const progressAtRef = useRef(progressAt)
  progressAtRef.current = progressAt
  const sim = useRef(null)
  if (!sim.current) sim.current = makeSim(mode, c1, c2)

  // Keep the backing store matched to the element size and the device pixel ratio.
  useEffect(() => {
    const canvas = canvasRef.current
    const fit = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr))
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
    }
    fit()
    const ro = new ResizeObserver(() => {
      fit()
      if (!animate) draw(canvas, sim.current, live.current, 0.016)
    })
    ro.observe(canvas)
    return () => ro.disconnect()
  }, [animate])

  // Animated: one requestAnimationFrame loop for the component's lifetime (it reads the newest props from `live`), paused
  // while the canvas is scrolled out of view.
  useEffect(() => {
    if (!animate) return
    const canvas = canvasRef.current
    let raf = 0
    let last = 0
    let dt = 1 / 60 // smoothed frame time: rAF timestamps jitter by a few ms, which would show as uneven spin and pulse speed
    const tick = (now) => {
      dt += (Math.min(0.05, (now - last) / 1000) - dt) * 0.15
      last = now
      if (progressAtRef.current) live.current.progress = progressAtRef.current(Date.now())
      draw(canvas, sim.current, live.current, dt)
      raf = requestAnimationFrame(tick)
    }
    const start = () => {
      if (raf) return
      last = performance.now()
      dt = 1 / 60
      raf = requestAnimationFrame(tick)
    }
    const stop = () => {
      cancelAnimationFrame(raf)
      raf = 0
    }
    const io = new IntersectionObserver(([entry]) => (entry.isIntersecting ? start() : stop()))
    io.observe(canvas)
    return () => {
      io.disconnect()
      stop()
    }
  }, [animate])

  // Static (animations off / reduced motion): one calm frame per change.
  const progressPct = Math.round(progress * 100)
  useEffect(() => {
    if (animate) return
    sim.current.pulses = []
    sim.current.p = { ...(PARAMS[mode] ?? PARAMS.idle), pulses: 0, band: 0, spin: 0, flicker: 0 } // calm: no motion, no alert flicker
    draw(canvasRef.current, sim.current, live.current, 0.016)
  }, [animate, mode, c1, c2, progressPct])

  // A little parallax: the sphere leans toward the pointer.
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const nx = ((e.clientX - r.left) / r.width) * 2 - 1
    const ny = ((e.clientY - r.top) / r.height) * 2 - 1
    sim.current.yawOffsetTarget = nx * 0.45
    sim.current.tiltTarget = 0.38 + ny * 0.3
  }
  const onLeave = () => {
    sim.current.yawOffsetTarget = 0
    sim.current.tiltTarget = 0.38
  }

  return <canvas ref={canvasRef} onPointerMove={onMove} onPointerLeave={onLeave} className="absolute inset-0 h-full w-full" role="img" aria-label={`J.A.R.V.I.S. AI core, ${mode}`} />
}
