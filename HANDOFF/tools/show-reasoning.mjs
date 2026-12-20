// Shows the hidden reasoning (`message.thinking`) gpt-oss produces for each model call of a question, plus tokens generated per call,
// through the REAL askAi pipeline (planner + answer) against the real Ollama with the synthetic portfolio (src/testing/aiFixture.js).
// Found that reasoning is NOT the cost with think:low (29-94 characters per call) - the tokens are the answer itself.
//   node HANDOFF/tools/show-reasoning.mjs "What is my net worth?" "Am I too concentrated?"
import { configureFormat } from '../../src/core/lib/format.js'
import { askAi } from '../../src/core/terminal/ai.js'
import { context } from '../../src/testing/aiFixture.js'

configureFormat({ locale: 'da-DK', currency: 'DKK' })
const questions = process.argv.slice(2).length ? process.argv.slice(2) : ['What is my net worth?', 'Am I too concentrated? Give me your honest read.']
let history = []
for (const q of questions) {
  const calls = []
  const fetchImpl = async (url, init) => {
    const res = await fetch(url, init)
    if (String(url).endsWith('/chat')) {
      const j = await res.clone().json()
      calls.push({ step: JSON.parse(init.body).format ? 'planner' : 'answer', out: j.eval_count, thinking: j.message?.thinking ?? '', content: j.message?.content })
    }
    return res
  }
  const r = await askAi(q, history, context, { fetchImpl })
  console.log(`\n##### ${q}\nFINAL: ${r.text || '(no text: a screen switch)'}`)
  if (!calls.length) console.log('(no model call was made)')
  for (const c of calls) console.log(`--- ${c.step}: ${c.out} tokens generated, ${c.thinking.length} chars of reasoning\nTHINKING: ${c.thinking}\nCONTENT: ${c.content}`)
  history = [...history, { role: 'user', content: q }, { role: 'assistant', content: r.text }]
}
