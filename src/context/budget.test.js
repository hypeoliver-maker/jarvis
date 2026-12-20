import { describe, expect, it } from 'vitest'
import { protocolInstructions, estimateTokens as providerEstimateTokens } from '../core/services/ai/structuredProtocol.js' // TEST-ONLY cross-import, measuring against the real provider format; src/context/ itself never imports a provider (see architecture.test.js)
import { DEFAULT_BUDGET, estimateSystemTokens, estimateTokens, fitToBudget } from './budget.js'

// Deterministic token budgeting (Phase 3.4, HANDOFF/05 "Assembly and budgets"). estimateTokens uses the SAME chars/3 convention the
// Ollama provider already measures its prompts with (src/core/services/ai/structuredProtocol.js's estimateTokens) - reimplemented
// here, not imported: src/context/ imports no provider. fitToBudget is a two-phase, order-preserving shrink: each section is first
// capped at its OWN sub-budget independently, then, only if the total is still over the overall cap, sections shrink further in
// priority order (recalled, then history, then stable) - system instructions, the in-run reserve and the user's current question are
// never touched, and a chunk is an atomic unit (a whole history exchange is one chunk, so it is dropped whole or not at all).

const chunk = (ref, tokens, payload = ref) => ({ ref, tokens, payload })

describe('estimateTokens: chars/3, rounded up - the project-wide convention', () => {
  it.each([['', 0], ['abc', 1], ['abcd', 2], ['x'.repeat(300), 100]])('estimateTokens(%j) -> %j', (text, tokens) => {
    expect(estimateTokens(text)).toBe(tokens)
  })

  it('treats undefined/null as empty', () => {
    expect(estimateTokens(undefined)).toBe(0)
    expect(estimateTokens(null)).toBe(0)
  })
})

describe('estimateSystemTokens: base + per-tool overhead', () => {
  it('scales with the number of tools', () => {
    expect(estimateSystemTokens(0)).toBe(DEFAULT_BUDGET.systemBase)
    expect(estimateSystemTokens(4)).toBe(DEFAULT_BUDGET.systemBase + 4 * DEFAULT_BUDGET.perTool)
  })
})

describe('fitToBudget: phase 1 - each section capped at its own sub-budget, independent of overall pressure', () => {
  it('everything under its own cap and the overall cap: nothing dropped', () => {
    const result = fitToBudget({ systemTokens: 100, questionTokens: 50, stable: [chunk('s1', 50)], recalled: [chunk('r1', 100)], history: [chunk('h1', 80)] })
    expect(result).toMatchObject({ ok: true, dropped: [] })
    expect(result.stable.map((c) => c.ref)).toEqual(['s1'])
    expect(result.recalled.map((c) => c.ref)).toEqual(['r1'])
    expect(result.history.map((c) => c.ref)).toEqual(['h1'])
  })

  it('recalled is capped at its own sub-budget even when the overall budget has plenty of spare room', () => {
    const recalled = [chunk('r1', 200), chunk('r2', 200), chunk('r3', 200)] // 600 total, over the 500 cap, but overall room is enormous
    const result = fitToBudget({ systemTokens: 100, questionTokens: 50, stable: [], recalled, history: [] })
    expect(result.ok).toBe(true)
    expect(result.recalled.reduce((s, c) => s + c.tokens, 0)).toBeLessThanOrEqual(DEFAULT_BUDGET.recalled)
    expect(result.recalled.map((c) => c.ref)).toEqual(['r1', 'r2']) // r3 (least important - last) was dropped, not r1
    expect(result.dropped).toEqual([{ ref: 'r3', section: 'recalled', reason: 'over_own_budget' }])
  })
})

describe('fitToBudget: phase 2 - only when still over the overall cap, shrink further, in order: recalled, then history, then stable', () => {
  it('shrinks recalled to nothing before touching history at all', () => {
    const tight = { ...DEFAULT_BUDGET, promptMax: 250 } // essential(100) + history(100) fits; recalled(200) is what has to go
    const recalled = [chunk('r1', 100), chunk('r2', 100)]
    const history = [chunk('h1', 100)]
    const result = fitToBudget({ systemTokens: 50, questionTokens: 50, inRunReserve: 0, stable: [], recalled, history }, tight)
    expect(result.ok).toBe(true)
    expect(result.recalled).toEqual([])
    expect(result.history.map((c) => c.ref)).toEqual(['h1']) // history survived: recalled was shrunk first
  })

  it('once recalled is empty, shrinks history before touching stable', () => {
    const tiny = { ...DEFAULT_BUDGET, promptMax: 250 }
    const stable = [chunk('s1', 50)]
    const recalled = [chunk('r1', 100)]
    const history = [chunk('h1', 100), chunk('h2', 100)]
    const result = fitToBudget({ systemTokens: 50, questionTokens: 0, inRunReserve: 0, stable, recalled, history }, tiny)
    expect(result.ok).toBe(true)
    expect(result.recalled).toEqual([])
    expect(result.stable.map((c) => c.ref)).toEqual(['s1']) // stable survived: history was shrunk first
    expect(result.history.length).toBeLessThan(2)
  })

  it('once recalled AND history are both exhausted, stable finally shrinks - in the order it was given, least important (last) first', () => {
    const tiny = { ...DEFAULT_BUDGET, promptMax: 180, inRun: 0 }
    const stable = [chunk('s1', 50), chunk('s2', 50), chunk('s3', 50)] // 150 total, under its own 300 cap - only overall pressure forces this
    const result = fitToBudget({ systemTokens: 50, questionTokens: 0, inRunReserve: 0, stable, recalled: [], history: [] }, tiny)
    expect(result.ok).toBe(true)
    expect(result.stable.map((c) => c.ref)).toEqual(['s1', 's2']) // s3 (least important - last) went; s1 and s2 kept their order
  })

  it('a history chunk is dropped as one whole unit (an exchange), never split into its messages', () => {
    const tiny = { ...DEFAULT_BUDGET, promptMax: 160 }
    const history = [
      { ref: 'h1', tokens: 60, payload: [{ role: 'user', content: 'Q1' }, { role: 'assistant', content: 'A1' }] },
      { ref: 'h2', tokens: 60, payload: [{ role: 'user', content: 'Q2' }, { role: 'assistant', content: 'A2' }] },
    ]
    const result = fitToBudget({ systemTokens: 50, questionTokens: 0, inRunReserve: 0, stable: [], recalled: [], history }, tiny)
    expect(result.history).toHaveLength(1)
    expect(result.history[0].payload).toHaveLength(2) // both messages of the surviving exchange, or none
  })

  it('recomputes after each removal: drops exactly as many low-priority items as needed, no more', () => {
    const cap = { ...DEFAULT_BUDGET, promptMax: 220 } // essential(50) + all 4 items (200) = 250, over by 30: dropping just r4 (50) is enough
    const recalled = [chunk('r1', 50), chunk('r2', 50), chunk('r3', 50), chunk('r4', 50)]
    const result = fitToBudget({ systemTokens: 50, questionTokens: 0, inRunReserve: 0, stable: [], recalled, history: [] }, cap)
    expect(result.ok).toBe(true)
    expect(result.totals.total).toBeLessThanOrEqual(cap.promptMax)
    expect(result.recalled.map((c) => c.ref)).toEqual(['r1', 'r2', 'r3']) // only r4 needed to go
  })
})

describe('fitToBudget: essential content (system, question, in-run reserve) is never trimmed', () => {
  it('rejects safely when essential content alone cannot fit, without touching optional content at all', () => {
    const small = { ...DEFAULT_BUDGET, promptMax: 100 }
    const result = fitToBudget({ systemTokens: 60, questionTokens: 60, inRunReserve: 0, stable: [chunk('s1', 10)], recalled: [chunk('r1', 10)], history: [] }, small)
    expect(result).toMatchObject({ ok: false, reason: 'essential_content_too_large' })
  })

  it('a long question is never truncated: optional sections shrink to zero around it instead', () => {
    const small = { ...DEFAULT_BUDGET, promptMax: 250 }
    const result = fitToBudget({ systemTokens: 50, questionTokens: 150, inRunReserve: 0, stable: [chunk('s1', 100)], recalled: [chunk('r1', 100)], history: [] }, small)
    expect(result.ok).toBe(true)
    expect(result.totals.questionTokens).toBe(150) // unchanged - there is no "trimmed question" concept anywhere
  })
})

describe('fitToBudget: determinism and totals', () => {
  it('the same input always produces the same output', () => {
    const input = { systemTokens: 100, questionTokens: 50, stable: [chunk('s1', 50)], recalled: [chunk('r1', 600)], history: [chunk('h1', 700)] }
    expect(fitToBudget(input)).toEqual(fitToBudget(input))
  })

  it('totals add up to what is actually kept, and match promptMax when nothing was dropped and the answer fits with room to spare', () => {
    const result = fitToBudget({ systemTokens: 100, questionTokens: 50, stable: [chunk('s1', 50)], recalled: [chunk('r1', 50)], history: [chunk('h1', 50)] })
    expect(result.totals.total).toBe(100 + 50 + DEFAULT_BUDGET.inRun + 50 + 50 + 50)
  })

  it('empty sections and a default budget produce a trivially-fitting result', () => {
    expect(fitToBudget({ systemTokens: 80, questionTokens: 0, stable: [], recalled: [], history: [] })).toMatchObject({ ok: true, dropped: [] })
  })
})

// A realistic 4-tool agent (the memory.* tools' actual name/description/params shapes, HANDOFF-05, not imported from tools.js so this
// measurement does not silently drift if that file's wording changes - the point is the FORMAT's overhead, not memory's own words).
const REALISTIC_TOOLS = [
  { name: 'memory.search', description: 'Search what has been remembered. Never returns anything from a namespace marked never-inject.', params: { type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 300 }, namespace: { type: 'string', minLength: 1, maxLength: 40 }, limit: { type: 'integer', minimum: 1, maximum: 8 } }, required: ['query'] } },
  { name: 'memory.remember', description: 'Propose one new fact, preference, decision or note to remember. The user decides whether to keep it.', params: { type: 'object', properties: { namespace: { type: 'string', minLength: 1, maxLength: 40 }, kind: { type: 'string', enum: ['fact', 'preference', 'decision', 'note'] }, text: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['namespace', 'kind', 'text'] } },
  { name: 'memory.update', description: 'Propose new words for an item the user already has, citing the id@revision it was last seen at.', params: { type: 'object', properties: { namespace: { type: 'string', minLength: 1, maxLength: 40 }, ref: { type: 'string', minLength: 3, maxLength: 60 }, text: { type: 'string', minLength: 1, maxLength: 300 } }, required: ['namespace', 'ref', 'text'] } },
  { name: 'memory.forget', description: 'Propose forgetting one item the user already has, citing the id@revision it was last seen at.', params: { type: 'object', properties: { namespace: { type: 'string', minLength: 1, maxLength: 40 }, ref: { type: 'string', minLength: 3, maxLength: 60 } }, required: ['namespace', 'ref'] } },
]
const realCost = (n) => providerEstimateTokens([{ content: protocolInstructions(REALISTIC_TOOLS.slice(0, n)) }])

describe('estimateSystemTokens vs. the REAL provider format: what the approximation is actually worth, measured', () => {
  // Ground truth (recorded here, not asserted verbatim, so a provider-side wording change does not fail this test spuriously - the
  // MAGNITUDE and DIRECTION of the gap are what matter): 1..4 realistic tools cost 359, 497, 626, 734 real tokens; estimateSystemTokens
  // gives 220, 360, 500, 640. The per-tool MARGINAL cost is close (measured ~108-138/tool vs. the documented 140); the FIXED base is
  // not (a real agent's fixed preamble measures roughly 230-240 tokens once any tool is present, not the documented 80) - the
  // provider's own "no tools at all" branch is a different, much shorter message (27 tokens) that this linear formula cannot capture
  // either. Phase 3.5 (not built) is where this estimate would actually gate a real request; until then, treat it as directional.

  it('the marginal per-tool cost is the same order of magnitude as the documented perTool, tool to tool', () => {
    const marginals = [2, 3, 4].map((n) => realCost(n) - realCost(n - 1))
    for (const m of marginals) {
      expect(m).toBeGreaterThan(DEFAULT_BUDGET.perTool * 0.5)
      expect(m).toBeLessThan(DEFAULT_BUDGET.perTool * 1.5)
    }
  })

  it('estimateSystemTokens under-estimates the real cost for a realistic multi-tool agent - by design a rough figure, not a measured one', () => {
    for (let n = 1; n <= REALISTIC_TOOLS.length; n++) {
      const estimated = estimateSystemTokens(n)
      const real = realCost(n)
      expect(estimated).toBeLessThan(real) // the gap this test exists to make visible, not to hide
      expect(estimated).toBeGreaterThan(real * 0.3) // but not wildly off either - same order of magnitude
    }
  })

  it('is at least directionally right: more tools cost more, in both the estimate and the real measurement', () => {
    const estimated = [1, 2, 3, 4].map((n) => estimateSystemTokens(n))
    const real = [1, 2, 3, 4].map((n) => realCost(n))
    expect(estimated).toEqual([...estimated].sort((a, b) => a - b))
    expect(real).toEqual([...real].sort((a, b) => a - b))
  })
})
