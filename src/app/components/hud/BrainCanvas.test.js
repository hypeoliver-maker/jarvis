import { describe, expect, it } from 'vitest'
import { draw, makeSim } from './BrainCanvas.jsx'

// A recording stand-in for CanvasRenderingContext2D: no pixels, but it sees every call and argument,
// so we can prove the renderer never produces NaN coordinates, draws in every state, and reacts to state.
function fakeCanvas(w = 460, h = 210) {
  const calls = { stroke: 0, fill: 0, arc: 0, lineTo: 0, bad: [] }
  const check = (name, args) => args.forEach((a) => typeof a === 'number' && !Number.isFinite(a) && calls.bad.push(`${name}(${args.join(',')})`))
  const gradient = { addColorStop: (o, c) => typeof c === 'string' || calls.bad.push('gradient color') }
  const ctx = new Proxy(
    { globalCompositeOperation: 'source-over' },
    {
      get: (t, k) => {
        if (k in t) return t[k]
        return (...args) => {
          check(String(k), args)
          if (k === 'stroke') calls.stroke++
          if (k === 'fill') calls.fill++
          if (k === 'arc') calls.arc++
          if (k === 'lineTo') calls.lineTo++
          return k.startsWith('create') ? gradient : undefined
        }
      },
      set: (t, k, v) => ((t[k] = v), true),
    },
  )
  return { canvas: { width: w, height: h, clientWidth: w, clientHeight: h, getContext: () => ctx }, calls }
}

const run = (mode, frames = 150) => {
  const { canvas, calls } = fakeCanvas()
  const sim = makeSim('idle', '#38e1ff', '#1c7e93')
  const live = { mode, c1: '#38e1ff', c2: '#7df3ff', progress: 0.4 }
  for (let i = 0; i < frames; i++) draw(canvas, sim, live, 1 / 60)
  return { calls, sim }
}

describe('BrainCanvas renderer', () => {
  it('draws the network in every state without ever producing a non-finite coordinate', () => {
    for (const mode of ['idle', 'scanning', 'thinking', 'alert', 'offline']) {
      const { calls } = run(mode)
      expect(calls.bad.slice(0, 3), mode).toEqual([])
      expect(calls.lineTo, mode).toBeGreaterThan(0)
      expect(calls.arc, mode).toBeGreaterThan(0)
    }
  })

  it('fires more data pulses while working than at rest, and none when offline', () => {
    const pulses = (mode) => run(mode, 240).sim.pulses.length
    expect(pulses('offline')).toBe(0)
    expect(pulses('idle')).toBeGreaterThanOrEqual(7)
    expect(pulses('scanning')).toBeGreaterThan(pulses('idle'))
    expect(pulses('thinking')).toBeGreaterThan(pulses('scanning'))
  })

  it('spins faster while syncing/analysing and eases (does not snap) between states', () => {
    const { canvas } = fakeCanvas()
    const sim = makeSim('idle', '#38e1ff', '#1c7e93')
    const live = { mode: 'thinking', c1: '#38e1ff', c2: '#ff2bd6', progress: 0 }
    draw(canvas, sim, live, 1 / 60)
    const firstFrameSpin = sim.p.spin
    for (let i = 0; i < 300; i++) draw(canvas, sim, live, 1 / 60)
    expect(firstFrameSpin).toBeLessThan(0.15) // still close to idle after one frame: eased
    expect(sim.p.spin).toBeGreaterThan(0.3) // converged on the analysing speed
    expect(sim.c2[0]).toBeGreaterThan(200) // colour eased toward magenta
  })

  it('does nothing (no crash) on a zero-sized canvas', () => {
    const { canvas, calls } = fakeCanvas(0, 0)
    draw(canvas, makeSim('idle', '#38e1ff', '#1c7e93'), { mode: 'idle', c1: '#38e1ff', c2: '#38e1ff', progress: 0 }, 0.016)
    expect(calls.stroke).toBe(0)
  })
})
