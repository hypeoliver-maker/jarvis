import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureFormat } from '../lib/format.js'
import { context, valuation } from '../../testing/aiFixture.js'
import { resetModel } from '../services/ai/ollama.js'
import { askAi, languageOf, SYSTEM, usableHistory } from './ai.js'
import { needsPlanner } from './planner.js'
import { localIntent } from './commands.js'

beforeAll(() => configureFormat({ locale: 'en-US', currency: valuation.baseCurrency }))
beforeEach(resetModel)

/**
 * A scripted Ollama: /tags lists a model, and /chat answers a planning call (one with a JSON schema) from `plans` and an answering call from
 * `answers`, in order. `calls` records every chat request.
 */
function fakeOllama({ plans = [], answers = [] }) {
  const calls = []
  const fetchImpl = vi.fn(async (url, init) => {
    if (String(url).endsWith('/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3:latest' }] }))
    const body = JSON.parse(init.body)
    calls.push(body)
    const reply = body.format ? plans.shift() : answers.shift()
    return new Response(JSON.stringify({ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }))
  })
  return { fetchImpl, calls }
}
const none = { intent: 'question', show: 'none', tools: [] }
// The planning call carries a JSON schema; the answering call does not. Found by that, not by position: a question the planner is
// skipped for (see needsPlanner) makes no planning call at all.
const planCall = (calls) => calls.find((c) => c.format)
const answerCalls = (calls) => calls.filter((c) => !c.format)

describe('askAi: plan, compute, answer, verify', () => {
  it('plans first (constrained to a schema, no data), then answers from a labelled data block', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Crypto is 245,295 DKK, 13.1% of net worth.'] })
    const out = await askAi('how much is in crypto, in percent?', [], context, { fetchImpl })
    expect(out).toMatchObject({ text: expect.stringMatching(/^Crypto is/), command: null, notice: null })

    const [plan, answer] = calls
    expect(plan.format.properties.show.enum).toContain('table')
    expect(plan.messages[0].content).toMatch(/Accounts: Broker One; Horizon Portfolio/)
    expect(plan.messages[0].content).not.toMatch(/== POSITIONS/) // the planner never sees the data block: its own short prompt, fast to read
    expect(plan.messages.at(-1)).toEqual({ role: 'user', content: 'how much is in crypto, in percent?' })
    expect(answer.format).toBeUndefined()
    expect(answer.messages[0].content.startsWith(`${SYSTEM}\n\nDATA:\n`)).toBe(true)
    expect(answer.messages[0].content).toMatch(/== OVERVIEW ==\nBase currency .*\nNet worth 1,870,187/)
    expect(answer.messages.at(-1)).toMatchObject({ role: 'user' })
    expect(answer.messages.at(-1).content).toMatch(/^how much is in crypto, in percent\?/)
    expect(answer.messages.at(-1).content).toMatch(/Use only figures from DATA and COMPUTED/)
  })

  it('keeps every command instruction out of the answering call, so the answer cannot turn into one', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Net worth is 1,870,187 DKK.'] })
    await askAi('net worth?', [], context, { fetchImpl })
    expect(answerCalls(calls)[0].messages[0].content).not.toMatch(/CMD:/)
  })

  it('runs a tool the planner asked for and hands the exact result to the answer', async () => {
    const plan = { intent: 'scenario', show: 'none', tools: [{ tool: 'scenario', target: 'crypto', change_pct: -30 }] }
    const { fetchImpl, calls } = fakeOllama({ plans: [plan], answers: ['Crypto would fall by 73,589 DKK, to a net worth of 1,796,599 DKK.'] })
    const out = await askAi('what if crypto drops 30%?', [], context, { fetchImpl })
    const user = calls[1].messages.at(-1).content
    expect(user).toMatch(/COMPUTED FOR THIS QUESTION[^]*Scenario: Crypto \(currently 245,295/)
    expect(user).toMatch(/falls by 73,589/)
    expect(out.notice).toBeNull()
    expect(out.plan.tools).toHaveLength(1)
  })

  it('adds the market section when the planner asks for the market tool or the question is about news', async () => {
    const viaTool = fakeOllama({ plans: [{ ...none, tools: [{ tool: 'market' }] }], answers: ['ok'] })
    await askAi('give me a summary of what is going on out there', [], context, { fetchImpl: viaTool.fetchImpl })
    expect(answerCalls(viaTool.calls)[0].messages[0].content).toMatch(/== MARKET/)
    expect(answerCalls(viaTool.calls)[0].messages.at(-1).content).toMatch(/question about the markets/)

    const viaWords = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('any news today?', [], context, { fetchImpl: viaWords.fetchImpl })
    expect(answerCalls(viaWords.calls)[0].messages[0].content).toMatch(/== MARKET/)

    const plain = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('what is my net worth?', [], context, { fetchImpl: plain.fetchImpl })
    expect(answerCalls(plain.calls)[0].messages[0].content).not.toMatch(/== MARKET/)
  })

  it('sends the last two exchanges along, clipped, and only the last exchange to the planner', async () => {
    const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:${'x'.repeat(2000)}` }))
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('and in crypto, what percent?', history, context, { fetchImpl })
    expect(planCall(calls).messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']) // the last exchange + the question
    const answerMessages = answerCalls(calls)[0].messages
    expect(answerMessages.length).toBe(1 + 4 + 1) // system + 4 earlier messages + the question
    expect(answerMessages.slice(1, -1).every((m) => m.content.length <= 350)).toBe(true)
    expect(answerMessages[1].content.startsWith('8:')).toBe(true)
  })

  it('for a data-quality question, hands over every problem and asks for all of them', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [{ ...none, tools: [{ tool: 'quality' }] }], answers: ['ok'] })
    await askAi('any problems with my data?', [], context, { fetchImpl })
    const user = answerCalls(calls)[0].messages.at(-1).content
    expect(user).toMatch(/COMPUTED FOR THIS QUESTION[^]*Price status and data problems[^]*1\) Verdict: NOT all prices are live/)
    expect(user).toMatch(/Never call an imported, typed, stale or unpriced value live/)
  })

  it('for "should I ..." asks for the holding\'s facts and the decision left to the user, and only then', async () => {
    const advice = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('Should I sell my Apple shares?', [], context, { fetchImpl: advice.fetchImpl })
    expect(answerCalls(advice.calls)[0].messages.at(-1).content).toMatch(/what to do with money.*the decision is the user's\. Do not say buy or sell/)
    const plain = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('how much is my Apple position worth?', [], context, { fetchImpl: plain.fetchImpl })
    expect(answerCalls(plain.calls)[0].messages.at(-1).content).not.toMatch(/what to do with money/)
  })

  it('fixes the label of a judgement when the model mixes the two languages', async () => {
    const da = fakeOllama({ plans: [none], answers: ['Krypto er 245,295 DKK. Min read: ikke for meget.'] })
    expect((await askAi('hvor meget krypto har jeg?', [], context, { fetchImpl: da.fetchImpl })).text).toBe('Krypto er 245,295 DKK. Min vurdering: ikke for meget.')
    const en = fakeOllama({ plans: [none], answers: ['Crypto is 245,295 DKK. Min read: fine.'] })
    expect((await askAi('how much crypto?', [], context, { fetchImpl: en.fetchImpl })).text).toBe('Crypto is 245,295 DKK. My read: fine.')
  })

  it('names Danish so the model replies in it', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Krypto er 245,295 DKK.'] })
    await askAi('hvor meget af min formue ligger i krypto?', [], context, { fetchImpl })
    expect(answerCalls(calls)[0].messages.at(-1).content).toMatch(/\[Answer in Danish\./)
  })
})

describe('askAi: the screen', () => {
  it('a pure "show me" request switches the screen and needs no answer (one call, not two)', async () => {
    const input = 'I want to look at my crypto holdings sorted by size'
    const { fetchImpl, calls } = fakeOllama({ plans: [{ intent: 'wants a table', show: 'table', tools: [] }] })
    const out = await askAi(input, [], context, { fetchImpl })
    expect(out).toMatchObject({ text: '', command: `table ${input}`, notice: null })
    expect(calls).toHaveLength(1)
  })

  it('a question that also asks to see something gets both, and the model is told not to describe the switch', async () => {
    const input = 'show me my crypto, how much is it?'
    const { fetchImpl, calls } = fakeOllama({ plans: [{ intent: 'both', show: 'table', tools: [] }], answers: ['Crypto is 245,295 DKK.'] })
    const out = await askAi(input, [], context, { fetchImpl })
    expect(out.command).toBe(`table ${input}`)
    expect(out.text).toMatch(/245,295/)
    expect(calls[1].messages.at(-1).content).toMatch(/The screen is being switched as asked: Showing the holdings table: (account )?Crypto Wallet.*Do not describe that/i)
  })

  it('never switches the screen for an analysis question, even if the model says to', async () => {
    const { fetchImpl } = fakeOllama({ plans: [{ intent: 'x', show: 'breakdown', tools: [] }], answers: ['NVDA moved most.'] })
    expect((await askAi('which holdings contributed most today?', [], context, { fetchImpl })).command).toBeNull()
  })
})

describe('askAi: no figure that is not in the data', () => {
  it('asks the model once to correct an invented figure, and returns the corrected answer', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Crypto is worth 999,999 DKK.', 'Crypto is 245,295 DKK.'] })
    const out = await askAi('how much crypto?', [], context, { fetchImpl })
    expect(out).toMatchObject({ text: 'Crypto is 245,295 DKK.', notice: null })
    expect(answerCalls(calls)).toHaveLength(2) // the draft and one correction
    const fix = answerCalls(calls)[1].messages
    expect(fix.at(-2)).toEqual({ role: 'assistant', content: 'Crypto is worth 999,999 DKK.' })
    expect(fix.at(-1).content).toMatch(/not in DATA or COMPUTED: 999,999/)
  })

  it('warns, in plain words, when the correction still contains an unverified figure', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Crypto is 999,999 DKK.', 'Crypto is 888,888 DKK.'] })
    const out = await askAi('how much crypto?', [], context, { fetchImpl })
    expect(answerCalls(calls)).toHaveLength(2) // one correction round, not a loop
    expect(out.text).toBe('Crypto is 888,888 DKK.')
    expect(out.notice).toMatch(/Could not verify against your data: 888,888\. Treat that figure as unconfirmed\./)
  })

  it('does not second-guess an answer whose figures all come from the data or the question', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['Net worth is 1,870,187 DKK; 30% is asked about.'] })
    expect((await askAi('what is 30% of my crypto?', [], context, { fetchImpl })).notice).toBeNull()
    expect(calls).toHaveLength(2)
  })

  it('treats a planner that fails to produce JSON as "no view, no tools" and still answers', async () => {
    const { fetchImpl } = fakeOllama({ plans: ['{ this is not json'], answers: ['Net worth is 1,870,187 DKK.'] })
    expect(await askAi('net worth?', [], context, { fetchImpl })).toMatchObject({ text: 'Net worth is 1,870,187 DKK.', command: null })
  })

  it('lets a dead Ollama surface as the readable error the terminal already handles', async () => {
    const down = vi.fn(async () => { throw new TypeError('fetch failed') })
    await expect(askAi('net worth?', [], context, { fetchImpl: down })).rejects.toThrow(/localhost:11434/)
  })
})

describe('askAi: only the model calls that can change something', () => {
  it('skips the planning call for a plain question, and still answers (one call, not two)', async () => {
    const { fetchImpl, calls } = fakeOllama({ answers: ['Net worth is 1,870,187 DKK.'] })
    const out = await askAi('what is my net worth right now?', [], context, { fetchImpl })
    expect(out).toMatchObject({ text: 'Net worth is 1,870,187 DKK.', command: null, plan: { view: null, tools: [] } })
    expect(calls).toHaveLength(1)
    expect(planCall(calls)).toBeUndefined()
  })

  it.each([
    ['what if crypto drops 30%?', 'a percentage'],
    ['how much would ETFs be if I add 50000?', 'money added'],
    ['list everything in Horizon Portfolio', 'a listing'],
    ['which position is doing worst?', 'a ranking'],
    ['explain my portfolio', 'a summary'],
    ['show me a chart', 'a screen switch'],
    ['hvad hvis krypto falder?', 'Danish what-if'],
    ['hvad er min største position?', 'Danish ranking'],
  ])('still plans when the question could need a tool or a screen switch: %s (%s)', async (question) => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi(question, [], context, { fetchImpl })
    expect(planCall(calls)).toBeDefined()
  })

  it('does not treat words that merely contain a trigger as one ("sector" must not read as "see")', () => {
    expect(needsPlanner('what sectors am I exposed to?')).toBe(false)
    expect(needsPlanner('Are there any problems with my data?')).toBe(false)
    expect(needsPlanner('Is there anything unusual about my portfolio right now?')).toBe(false)
  })

  it('a question with no answer after it is dropped from the history sent along, so it is not answered a second time', () => {
    const h = [
      { role: 'user', content: 'how much is in ETFs?' },
      { role: 'assistant', content: 'ETFs are 1,104,269 DKK.' },
      { role: 'user', content: 'show me a table of my ETFs' }, // a pure screen switch: nothing was said back
      { role: 'assistant', content: '' },
      { role: 'user', content: 'and in crypto?' },
      { role: 'assistant', content: 'Crypto is 245,295 DKK.' },
    ]
    expect(usableHistory(h).map((m) => m.content)).toEqual(['how much is in ETFs?', 'ETFs are 1,104,269 DKK.', 'and in crypto?', 'Crypto is 245,295 DKK.'])
    expect(usableHistory([{ role: 'user', content: 'a question that is still unanswered' }])).toEqual([])
  })

  it('the answer gets the same whole data block for every question (only the market section varies), so Ollama has already read it', async () => {
    const dataOf = async (q) => {
      const { fetchImpl, calls } = fakeOllama({ answers: ['ok'] })
      await askAi(q, [], context, { fetchImpl })
      return answerCalls(calls)[0].messages[0].content
    }
    const a = await dataOf('How far am I from my target allocation?')
    const b = await dataOf('What sectors am I exposed to?')
    const c = await dataOf('Am I too concentrated?')
    expect(a).toBe(b)
    expect(b).toBe(c)
    for (const section of ['== OVERVIEW', '== TARGET ALLOCATION', '== PROFIT AND LOSS', '== CONCENTRATION AND EXPOSURE', '== NET WORTH HISTORY', '== POSITIONS']) expect(a).toContain(section)
    expect(a).not.toContain('== MARKET') // the one section that is added only when asked
  })

  it('the planning call is its own short prompt: it carries no data block, so it is quick to read', async () => {
    const { fetchImpl, calls } = fakeOllama({ plans: [none], answers: ['ok'] })
    await askAi('what is my profit, in percent?', [], context, { fetchImpl })
    const plan = planCall(calls).messages
    expect(plan[0].content).not.toContain('DATA:')
    expect(plan[0].content.length).toBeLessThan(answerCalls(calls)[0].messages[0].content.length / 2)
  })

  it('streams only the first draft of the answer, never the planner or the correction round', async () => {
    const seen = []
    const { fetchImpl } = fakeOllama({ plans: [none], answers: ['Crypto is 245,295 DKK.'] }) // serves /tags, the planner, and the (non-streamed) correction
    const streamedCalls = []
    const streamed = vi.fn(async (url, init) => {
      if (String(url).endsWith('/tags')) return fetchImpl(url, init)
      const body = JSON.parse(init.body)
      streamedCalls.push({ planner: !!body.format, stream: body.stream })
      if (body.stream) {
        const text = body.messages.at(-1).content.includes('not in DATA or COMPUTED') ? 'Crypto is 245,295 DKK.' : 'Crypto is worth 999,999 DKK.'
        const lines = [text.slice(0, 9), text.slice(9)].map((c) => JSON.stringify({ message: { role: 'assistant', content: c } })).concat(JSON.stringify({ done: true, done_reason: 'stop', message: { content: '' } }))
        return new Response(new ReadableStream({ start(c) { lines.forEach((l) => c.enqueue(new TextEncoder().encode(l + '\n'))); c.close() } }))
      }
      return fetchImpl(url, init)
    })
    const out = await askAi('how much crypto, in percent?', [], context, { fetchImpl: streamed, onToken: (t) => seen.push(t) })
    expect(seen).toEqual(['Crypto is', 'Crypto is worth 999,999 DKK.']) // the draft, growing
    expect(out.text).toBe('Crypto is 245,295 DKK.') // the correction replaced it: a draft is not a verified answer
    expect(streamedCalls).toEqual([
      { planner: true, stream: false }, // the planner: JSON, whole
      { planner: false, stream: true }, // the first draft: streamed
      { planner: false, stream: false }, // the correction: whole, it replaces the draft
    ])
  })
})

describe('the persona prompt', () => {
  it('carries the rules that make answers trustworthy and consistent', () => {
    expect(SYSTEM).toMatch(/J\.A\.R\.V\.I\.S\./)
    expect(SYSTEM).toMatch(/first sentence is the answer/)
    expect(SYSTEM).toMatch(/Never calculate, round, convert or estimate a figure/)
    expect(SYSTEM).toMatch(/"My read:"/)
    expect(SYSTEM).toMatch(/do not tell them to buy or sell/)
    expect(SYSTEM).toMatch(/not in your data/)
    expect(SYSTEM).toMatch(/Never repeat, re-list or re-answer/) // a follow-up's earlier answers are context, not something to say again
    expect(SYSTEM).toMatch(/give both/) // an amount and its percentage
    expect(SYSTEM).toMatch(/name the largest position with its share/) // a concentration read judges, it does not list the allocation
  })
})

describe('languageOf', () => {
  it('names Danish so the model answers in it, and stays quiet for English', () => {
    expect(languageOf('hvor stor en del af min formue ligger i krypto?')).toBe('Danish')
    expect(languageOf('vis mig en graf')).toBe('Danish')
    expect(languageOf('hvad er min formue')).toBe('Danish')
    expect(languageOf('how much of my money is in crypto?')).toBeNull()
    expect(languageOf('what is my biggest holding and why')).toBeNull()
    expect(languageOf('net worth')).toBeNull()
  })
})

describe('localIntent: short phrases and actions stay instant, sentences go to the model', () => {
  it.each(['networth', 'movers', 'portfolios', 'chart 1w', 'show me the table sorted by day', 'edit fidelity', 'settings', 'help'])('%s -> local', (t) => {
    expect(localIntent(t)).not.toBeNull()
  })

  it.each(['how much of my money is in crypto right now?', 'hvor meget er min portefølje værd i alt i dag', 'what is my biggest holding and why', 'blorp'])('%s -> AI', (t) => {
    expect(localIntent(t)).toBeNull()
  })
})
