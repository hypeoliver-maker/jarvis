import { describe, expect, it } from 'vitest'
import { createMemoryRecords } from '../platform/records.js'
import { flakyRecords } from '../testing/fakeRecords.js'
import { createConversationLog, ConversationError, recentMessages } from './conversation.js'
import { createIds } from './ids.js'

// The conversation log (Phase 3.3, HANDOFF/05): a record of what was said, not truth - separate from memory items, on the SAME
// platform.records line store 3.1 built, but with its own simple (unchained) line format: each turn is a self-contained record, so one
// malformed line never quarantines the lines after it the way a damaged memory journal does. One collection per conversation, plus a
// shared index; every read and write names an environment (decision D8) and conversations never cross it.

const T0 = 1_000_000
const MINUTE = 60_000

function openLog(over = {}) {
  let clock = T0
  let n = 0
  const lines = flakyRecords(createMemoryRecords())
  const ids = createIds({ now: () => clock, random: () => ((n++ * 7919) % 1679616) / 1679616 })
  const log = createConversationLog({ lines, now: () => clock, ids, ...over })
  return { log, lines, tick: (ms = MINUTE) => void (clock += ms) }
}

const turn = (conversationId, over = {}) => ({
  env: 'real',
  conversationId,
  runId: 'run-1',
  status: 'ok',
  userText: 'How much is in crypto?',
  assistantText: 'Crypto is 24.500 EUR, 8.1% of net worth.',
  tools: [{ name: 'memory.search', status: 'executed' }],
  sensitivity: 'normal',
  manifestRef: 'manifest-1',
  ...over,
})

async function withConversation(log, env = 'real') {
  const { id } = await log.startConversation(env)
  return id
}

describe('starting and appending', () => {
  it('a conversation must be started before anything can be appended to it', async () => {
    const { log } = openLog()
    await expect(log.append(turn('c-unknown'))).rejects.toMatchObject({ code: 'unknown_conversation' })
  })

  it('append order is preserved: turns come back in the order they were written', async () => {
    const { log } = openLog()
    const id = await withConversation(log)
    await log.append(turn(id, { userText: 'First question.', assistantText: 'First answer.' }))
    await log.append(turn(id, { userText: 'Second question.', assistantText: 'Second answer.' }))
    await log.append(turn(id, { userText: 'Third question.', assistantText: 'Third answer.' }))
    expect((await log.turns('real', id)).map((t) => t.userText)).toEqual(['First question.', 'Second question.', 'Third question.'])
  })

  it('keeps only { name, status } per tool: no arguments, no raw result ever lands in the log', async () => {
    const { log } = openLog()
    const id = await withConversation(log)
    await expect(
      log.append(turn(id, { tools: [{ name: 'memory.search', status: 'executed', args: { query: 'secret' } }] })),
    ).rejects.toMatchObject({ code: 'invalid_tools' })
    await expect(log.append(turn(id, { tools: [{ name: 'memory.search', status: 'executed', result: 'raw output' }] }))).rejects.toMatchObject({ code: 'invalid_tools' })
    await log.append(turn(id, { tools: [{ name: 'memory.search', status: 'executed' }] }))
    expect((await log.turns('real', id))[0].tools).toEqual([{ name: 'memory.search', status: 'executed' }])
  })

  it('an "ok" status needs a non-empty assistant text; "empty" and "error" do not', async () => {
    const { log } = openLog()
    const id = await withConversation(log)
    await expect(log.append(turn(id, { status: 'ok', assistantText: '' }))).rejects.toMatchObject({ code: 'invalid_status' })
    await log.append(turn(id, { status: 'empty', assistantText: '' }))
    await log.append(turn(id, { status: 'error', assistantText: '' }))
    expect((await log.turns('real', id)).map((t) => t.status)).toEqual(['empty', 'error'])
  })

  it('rejects an invalid sensitivity value instead of silently storing it', async () => {
    const { log } = openLog()
    const id = await withConversation(log)
    await expect(log.append(turn(id, { sensitivity: 'top-secret' }))).rejects.toMatchObject({ code: 'invalid_sensitivity' })
  })
})

describe('persistence / reload', () => {
  it('a freshly opened log over the same records sees exactly the same turns', async () => {
    const { log, lines } = openLog()
    const id = await withConversation(log)
    await log.append(turn(id, { userText: 'Q1', assistantText: 'A1' }))
    await log.append(turn(id, { userText: 'Q2', assistantText: 'A2' }))
    const reopened = createConversationLog({ lines, now: () => T0, ids: createIds({ now: () => T0 }) })
    expect(await reopened.turns('real', id)).toEqual(await log.turns('real', id))
    expect(await reopened.conversations('real')).toEqual(await log.conversations('real'))
  })

  it('a line store that refuses to append leaves nothing behind and raises a clear error', async () => {
    const { log, lines } = openLog()
    const id = await withConversation(log)
    lines.failing.append = true
    await expect(log.append(turn(id))).rejects.toMatchObject({ code: 'store_unavailable' })
    lines.failing.append = false
    expect(await log.turns('real', id)).toEqual([])
  })
})

describe('malformed / corrupt records', () => {
  it('a hand-corrupted line is skipped; the well-formed lines around it still come back, in order', async () => {
    const { log, lines } = openLog()
    const id = await withConversation(log)
    await log.append(turn(id, { userText: 'Before.', assistantText: 'Before answer.' }))
    const raw = await lines.readAll(`conv-real-${id}`)
    await lines.rewrite(`conv-real-${id}`, [...raw, 'not json at all'])
    await log.append(turn(id, { userText: 'After.', assistantText: 'After answer.' }))
    expect((await log.turns('real', id)).map((t) => t.userText)).toEqual(['Before.', 'After.'])
  })

  it('a well-formed line for the wrong conversation or environment is skipped, not trusted', async () => {
    const { log, lines } = openLog()
    const id = await withConversation(log)
    await lines.append(`conv-real-${id}`, JSON.stringify({ v: 1, env: 'real', conversationId: 'c-someone-else', runId: 'r', status: 'ok', userText: 'x', assistantText: 'y', tools: [], sensitivity: 'normal', manifestRef: null }))
    await lines.append(`conv-real-${id}`, JSON.stringify({ v: 1, env: 'dummy', conversationId: id, runId: 'r', status: 'ok', userText: 'x', assistantText: 'y', tools: [], sensitivity: 'normal', manifestRef: null }))
    await log.append(turn(id, { userText: 'Genuine.', assistantText: 'Genuine answer.' }))
    expect((await log.turns('real', id)).map((t) => t.userText)).toEqual(['Genuine.'])
  })

  it('an unreadable line store fails the read with a clear error rather than pretending the log is empty', async () => {
    const { log, lines } = openLog()
    const id = await withConversation(log)
    lines.failing.readAll = true
    await expect(log.turns('real', id)).rejects.toMatchObject({ code: 'store_unavailable' })
  })
})

describe('conversation isolation', () => {
  it('two conversations in the same environment never see each other\'s turns', async () => {
    const { log } = openLog()
    const a = await withConversation(log)
    const b = await withConversation(log)
    await log.append(turn(a, { userText: 'In A.', assistantText: 'A answers.' }))
    await log.append(turn(b, { userText: 'In B.', assistantText: 'B answers.' }))
    expect((await log.turns('real', a)).map((t) => t.userText)).toEqual(['In A.'])
    expect((await log.turns('real', b)).map((t) => t.userText)).toEqual(['In B.'])
  })

  it('the same conversation id in different environments is not the same conversation', async () => {
    const { log } = openLog()
    const real = await withConversation(log, 'real')
    await log.append({ ...turn(real), env: 'real', conversationId: real })
    expect(await log.turns('dummy', real)).toEqual([])
  })

  it('a new conversation never inherits turns from an older one: it starts with none', async () => {
    const { log } = openLog()
    const first = await withConversation(log)
    await log.append(turn(first, { userText: 'Old conversation.', assistantText: 'Old answer.' }))
    const second = await withConversation(log)
    expect(await log.turns('real', second)).toEqual([])
  })
})

describe('the index', () => {
  it('lists every started conversation for one environment, most recently active last', async () => {
    const { log, tick } = openLog()
    const a = await withConversation(log)
    tick()
    const b = await withConversation(log)
    tick()
    await log.append(turn(a, { userText: 'x', assistantText: 'y' })) // touches A again, most recent now
    const list = await log.conversations('real')
    expect(list.map((c) => c.id)).toEqual([b, a])
    expect(list.find((c) => c.id === a).turnCount).toBe(1)
  })

  it('an environment with no conversations yet has an empty index', async () => {
    const { log } = openLog()
    expect(await log.conversations('dummy')).toEqual([])
  })
})

describe('recentMessages(): whole exchanges only, clipped, matching the legacy target of ~4 messages / 350 chars', () => {
  const t = (n, over = {}) => ({ status: 'ok', userText: `Question ${n}.`, assistantText: `Answer ${n}.`, sensitivity: 'normal', ...over })

  it('defaults to the last 2 exchanges (4 messages), oldest of the kept window first', () => {
    const turns = [t(1), t(2), t(3)]
    expect(recentMessages(turns)).toEqual([
      { role: 'user', content: 'Question 2.' },
      { role: 'assistant', content: 'Answer 2.' },
      { role: 'user', content: 'Question 3.' },
      { role: 'assistant', content: 'Answer 3.' },
    ])
  })

  it('never returns a dangling half: an odd message budget still yields whole exchanges only', () => {
    const turns = [t(1), t(2), t(3)]
    expect(recentMessages(turns, { messages: 5 }).length).toBe(4) // floor(5/2) = 2 exchanges, never 2.5
  })

  it('clips each message to the given length (default 350)', () => {
    const long = 'x'.repeat(500)
    const messages = recentMessages([t(1, { assistantText: long })], { messages: 2 })
    expect(messages[1].content).toHaveLength(350)
  })

  it('skips "empty" and "error" turns entirely - never a lone user half from a turn with no usable answer', () => {
    const turns = [t(1), t(2, { status: 'empty', assistantText: '' }), t(3, { status: 'error' }), t(4)]
    expect(recentMessages(turns, { messages: 10 }).map((m) => m.content)).toEqual(['Question 1.', 'Answer 1.', 'Question 4.', 'Answer 4.'])
  })

  it('excludes a sensitive turn by default, but includes it when explicitly asked for', () => {
    const turns = [t(1, { sensitivity: 'sensitive' }), t(2)]
    expect(recentMessages(turns, { messages: 10 }).map((m) => m.content)).toEqual(['Question 2.', 'Answer 2.'])
    expect(recentMessages(turns, { messages: 10, includeSensitive: true }).map((m) => m.content)).toEqual(['Question 1.', 'Answer 1.', 'Question 2.', 'Answer 2.'])
  })

  it('an empty list of turns yields an empty history', () => {
    expect(recentMessages([])).toEqual([])
  })
})

describe('log.recent(): the async convenience that reads then flattens', () => {
  it('matches recentMessages(await log.turns(...))', async () => {
    const { log } = openLog()
    const id = await withConversation(log)
    await log.append(turn(id, { userText: 'Q1', assistantText: 'A1' }))
    await log.append(turn(id, { userText: 'Q2', assistantText: 'A2' }))
    expect(await log.recent('real', id)).toEqual(recentMessages(await log.turns('real', id)))
  })
})

describe('the error type', () => {
  it('is a ConversationError with a stable code', async () => {
    const { log } = openLog()
    try {
      await log.append(turn('c-unknown'))
      throw new Error('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(ConversationError)
      expect(e.code).toBe('unknown_conversation')
    }
  })
})
