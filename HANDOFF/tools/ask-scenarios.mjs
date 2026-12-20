// Manual smoke test of the terminal AI: a few different kinds of question in one conversation (so history flows), through the real
// askAi against the real Ollama, and for every model call which model actually served it (request AND response `model` field), whether
// `think` was sent, whether it was the structured planner call, how many messages went along, and how long it took.
//   node HANDOFF/tools/ask-scenarios.mjs            the built-in five
//   node HANDOFF/tools/ask-scenarios.mjs "q1" "q2"  your own
import { configureFormat } from '../../src/core/lib/format.js'
import { askAi } from '../../src/core/terminal/ai.js'
import { context } from '../../src/testing/aiFixture.js'

configureFormat({ locale: 'da-DK', currency: 'DKK' })
const given = process.argv.slice(2)
const scenarios = given.length
  ? given.map((q, i) => [`question ${i + 1}`, q])
  : [
      ['simple', 'Hej! What can you help me with?'],
      ['portfolio', 'What is my net worth?'],
      ['multi-data', 'Which of my accounts holds the most crypto, and what share of my total net worth is that crypto?'],
      ['tool / screen switch', 'Show me a table of my ETFs'],
      ['tool / compute', 'How far am I from my target allocation?'],
    ]
const calls = []
const fetchImpl = async (url, init) => {
  const res = await fetch(url, init)
  if (String(url).endsWith('/chat')) {
    const req = JSON.parse(init.body)
    const j = await res.clone().json()
    calls.push({ requested: req.model, served: j.model, think: req.think, planner: !!req.format, messages: req.messages.length, generated: j.eval_count, ms: Math.round((j.total_duration ?? 0) / 1e6) })
  }
  return res
}
let history = []
for (const [label, q] of scenarios) {
  calls.length = 0
  const t0 = Date.now()
  let r
  try {
    r = await askAi(q, history, context, { fetchImpl })
  } catch (e) {
    r = { text: `ERROR ${e.message}` }
  }
  console.log(`\n=== ${label} (${((Date.now() - t0) / 1000).toFixed(1)} s)\nQ: ${q}\nA: ${r.text || '(none)'}\nscreen command: ${r.command ?? '-'}   notice: ${r.notice ?? '-'}\nmodel calls: ${JSON.stringify(calls)}`)
  history = [...history, { role: 'user', content: q }, { role: 'assistant', content: r.text ?? '' }]
}
