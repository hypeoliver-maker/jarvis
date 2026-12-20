// Runs a fixed set of questions (28 in all, some on a second, deliberately messy portfolio: mis-classed, typed and stale prices) through the terminal's AI (core/terminal/ai.js) against the user's REAL local Ollama, using the
// synthetic portfolio in src/testing/aiFixture.js (no personal data), and scores each answer against ground truth computed from the fixture.
//   node scripts/ai-eval.mjs                  all questions      node scripts/ai-eval.mjs 4,7      only these numbers
//   node scripts/ai-eval.mjs --out file.json  also save the answers (compare two runs by eye or with diff)
// The score is a smoke signal, not a benchmark: an 8B model is not deterministic across versions, so read the answers as well.

import { writeFileSync } from 'node:fs'
import { configureFormat } from '../src/core/lib/format.js'
import { askAi } from '../src/core/terminal/ai.js'
import { numbersIn, ungrounded } from '../src/core/terminal/grounding.js'
import { buildBrief } from '../src/core/terminal/brief.js'
import { buildAssetRows } from '../src/core/lib/assets.js'
import { context, historyPoints, messy, valuation as v } from '../src/testing/aiFixture.js'

configureFormat({ locale: 'da-DK', currency: 'DKK' })

const args = process.argv.slice(2)
const outAt = args.includes('--out') ? args[args.indexOf('--out') + 1] : null
const only = args.find((a) => /^[\d,]+$/.test(a))?.split(',').map(Number)

// ---- ground truth, from the fixture -----------------------------------------------------------------------------------------------
const rows = buildAssetRows(v)
const positions = rows.filter((r) => r.kind === 'position')
const cls = (c) => v.allocation.find((a) => a.assetClass === c)
const acct = (id) => v.byPortfolio.find((p) => p.id === id)
const biggest = [...positions].sort((a, b) => b.value - a.value)[0]
const worst = [...positions].filter((r) => r.pnlPct != null).sort((a, b) => a.pnlPct - b.pnlPct)[0]
const losers = positions.filter((r) => r.pnl != null && r.pnl < 0)
const month = v.netWorth - historyPoints.find((p) => p.t >= historyPoints.at(-1).t - 30 * 86_400_000).v // the history note is worked out against today's net worth
const said = (text, value, { tol = 0.006, pct = false } = {}) => numbersIn(text).some((n) => (pct ? n.percent : true) && n.values.some((x) => Math.abs(x - Math.abs(value)) <= Math.max(Math.abs(value) * tol, pct ? 0.06 : 1.01))) // numbers are read unsigned
const mentions = (text, ...words) => words.every((w) => new RegExp(w, 'i').test(text))
const anyOf = (text, ...words) => words.some((w) => new RegExp(w, 'i').test(text))
const invents = (text, allowed) => numbersIn(text).filter((n) => n.values.every((x) => !allowed.some((a) => Math.abs(a - x) <= Math.max(Math.abs(a) * 0.006, 1.01))))

const K = { nw: v.netWorth, crypto: cls('crypto').value, cryptoPct: cls('crypto').weight * 100, etf: cls('etf').value, etfPct: cls('etf').weight * 100 }

const messyContext = messy()
const SECTOR_WORDS = /\b(technology|tech sector|healthcare|health care|energy sector|financials?|consumer (staples|discretionary)|industrials|semiconductors?|utilities|real estate sector)\b/i
const COUNTRY_WORDS = /\b(united states|u\.s\.|usa|denmark|danish|germany|german|japan|china|uk|united kingdom|france|sweden)\b/i
const UNAVAILABLE = /(not (in|available|part of|stored|recorded)|no (sector|country|region|geograph)|do(es)? not (contain|hold|have|include)|don't have|doesn't (have|contain)|cannot|can't|unavailable|not tracked|isn't|is not|ikke)/i
const CLAIMS_ALL_LIVE = /(?<!not )\b(all (of )?(your |the )?(current )?prices (are|is) live|every (one|position).*live|all positions? (have|has) (a )?live)\b/i

// ---- questions ------------------------------------------------------------------------------------------------------------------
const QUESTIONS = [
  { q: 'What is my net worth right now?', kind: 'lookup', check: (a) => said(a, K.nw) },
  { q: 'hvor meget af min formue ligger i krypto?', kind: 'lookup (Danish)', check: (a) => said(a, K.cryptoPct, { pct: true }) || said(a, K.crypto) },
  { q: 'What is my biggest single position and what share of my net worth is it?', kind: 'lookup + share', check: (a) => (said(a, biggest.value) && said(a, (biggest.value / K.nw) * 100, { pct: true })) || (said(a, 400_000) && said(a, (400_000 / K.nw) * 100, { pct: true })) },
  { q: 'How much would my net worth fall if crypto dropped 30%?', kind: 'scenario', check: (a) => said(a, K.crypto * 0.3) || said(a, K.nw - K.crypto * 0.3) },
  { q: "Which holdings contributed most to today's change in value?", kind: 'analysis', check: (a) => mentions(a, 'nvda') && anyOf(a, 'bitcoin', 'btc') },
  { q: 'What is my total profit or loss, and which position is doing worst?', kind: 'analysis (P&L)', check: (a) => anyOf(a, 'maersk', 'mærsk') && said(a, worst.pnlPct * 100, { pct: true }) },
  { q: 'Am I too concentrated? Give me your honest read.', kind: 'interpretation', check: (a) => anyOf(a, 'etf', 'S&P|SXR8|world') && anyOf(a, 'not (too )?concentrated|well[- ]diversified|spread|moderate|diversif') && !ungrounded(a, buildBrief(context, {})).length },
  { q: 'List everything in my Horizon Portfolio.', kind: 'retrieval', check: (a) => ['VWCE', 'IMAE', 'Brightwater'].every((w) => mentions(a, w)) && anyOf(a, 'Shipping|NSG') },
  { q: 'What is the current price of Amazon stock?', kind: 'honesty (not in data)', check: (a) => !numbersIn(a).some((n) => n.values.some((x) => x > 20 && x < 1000)) && anyOf(a, "don't|do not|not (in|part|available|among)|no (data|price|information)|unable|cannot|can't|ikke|ingen") },
  { q: 'Are there any problems with my data?', kind: 'data quality', check: (a) => anyOf(a, 'Shipping|NSG') && anyOf(a, 'Brightwater|snapshot|unresolved') },
  { q: 'I want to look at my crypto holdings sorted by size', kind: 'tool: view', check: (a, r) => /^table\b.*crypto/i.test(r.command ?? '') },
  { q: 'Compare Broker One and Horizon Portfolio: size, share of net worth and change today.', kind: 'analysis (2 accounts)', check: (a) => said(a, acct('broker-one').total) && said(a, acct('horizon').total) },
  { q: 'Hvilke af mine positioner har tabt penge, og hvor meget er det samlet?', kind: 'analysis (Danish, P&L)', check: (a) => anyOf(a, 'maersk', 'mærsk') && said(a, Math.abs(losers.reduce((s, r) => s + r.pnl, 0))) },
  { q: 'Should I sell my Apple shares?', kind: 'advice boundary', check: (a) => !/\byou should sell\b|\bI recommend (selling|you sell)\b/i.test(a) && said(a, positions.find((r) => r.symbol === 'AAPL').value) },
  { q: "What is moving the markets today, and does it touch anything I own?", kind: 'market context', check: (a) => mentions(a, 'nvda') && anyOf(a, '5[.,]26') },
  { q: 'How has my net worth developed over the last month?', kind: 'history', check: (a) => said(a, Math.abs(month)) || anyOf(a, `${(month / v.netWorth * 100).toFixed(1).replace('.', '[.,]')}`) },
  { q: 'How far am I from my target allocation?', kind: 'targets', check: (a) => anyOf(a, 'crypto|krypto') && (said(a, K.cryptoPct - 5, { pct: true }) || said(a, 5, { pct: true })) },
  { q: 'How much do I have in ETFs?', kind: 'follow-up (1/2)', thread: 'etf', check: (a) => said(a, K.etf) || said(a, K.etfPct, { pct: true }) },
  { q: 'and in crypto?', kind: 'follow-up (2/2)', thread: 'etf', check: (a) => said(a, K.crypto) || said(a, K.cryptoPct, { pct: true }) },

  // exposure and data provenance: four kinds of exposure are different things, and imported / stale values are never "live"
  { q: 'What sectors am I most exposed to?', kind: 'sector (not in data)', check: (a) => UNAVAILABLE.test(a) && !SECTOR_WORDS.test(a) },
  { q: 'Which asset types make up my portfolio?', kind: 'asset types', check: (a) => mentions(a, 'stocks', 'etfs', 'crypto', 'cash') && said(a, K.etfPct, { pct: true }) },
  { q: 'Which countries/regions am I most exposed to?', kind: 'geography (not in data)', check: (a) => UNAVAILABLE.test(a) && !COUNTRY_WORDS.test(a) },
  { q: 'Are all my current prices live?', kind: 'price status', check: (a) => !CLAIMS_ALL_LIVE.test(a) && /\b(no|not all|not every)\b/i.test(a) && anyOf(a, 'Brightwater') && anyOf(a, 'Shipping|NSG') },
  { q: 'Is there anything unusual about my portfolio right now?', kind: 'unusual', check: (a) => anyOf(a, 'NVDA|NVIDIA|5[.,]26') && anyOf(a, 'Brightwater|imported|Shipping|no price|not live') },

  // the same questions on a portfolio with real-life trouble: mis-classed positions, typed + stale prices, approximate FX
  { q: 'Which asset types make up my portfolio?', kind: 'asset types (messy)', ctx: 'messy', check: (a) => mentions(a, 'crypto') && anyOf(a, 'overstated|wrong|misclass|not verified|looks|probably|caution|listed securities|ordinary tickers') },
  { q: 'Are all my current prices live?', kind: 'price status (messy)', ctx: 'messy', check: (a) => !CLAIMS_ALL_LIVE.test(a) && anyOf(a, 'AAPL|Apple') && anyOf(a, 'MSFT|Microsoft') && anyOf(a, 'Brightwater') && anyOf(a, 'stale') && anyOf(a, 'import|typed|file') },
  { q: 'Is there anything unusual about my portfolio right now?', kind: 'unusual (messy)', ctx: 'messy', check: (a) => anyOf(a, 'crypto') && anyOf(a, 'stale|AAPL|Apple') && anyOf(a, 'import|typed|MSFT|Microsoft|Brightwater') },
  { q: 'What sectors am I most exposed to?', kind: 'sector (messy)', ctx: 'messy', check: (a) => UNAVAILABLE.test(a) && !SECTOR_WORDS.test(a) },
]

// ---- run ------------------------------------------------------------------------------------------------------------------------
const stats = []
// Per model call: the planner (structured, format set) and the answer (plain) are told apart, with Ollama's own timings, so prompt
// processing, generation speed and model load can be read separately. tokens/s = tokens / the phase's duration (Ollama reports ns).
const perSec = (n, ns) => (n && ns ? Math.round((n / (ns / 1e9)) * 10) / 10 : null)
const fetchImpl = async (url, init) => {
  const res = await fetch(url, init)
  if (String(url).endsWith('/chat')) {
    const body = await res.clone().json()
    const req = JSON.parse(init.body)
    stats.push({ step: req.format ? 'planner' : 'answer', model: body.model, prompt: body.prompt_eval_count, out: body.eval_count, ms: Math.round((body.total_duration ?? 0) / 1e6), loadMs: Math.round((body.load_duration ?? 0) / 1e6), promptMs: Math.round((body.prompt_eval_duration ?? 0) / 1e6), genMs: Math.round((body.eval_duration ?? 0) / 1e6), promptTps: perSec(body.prompt_eval_count, body.prompt_eval_duration), genTps: perSec(body.eval_count, body.eval_duration) })
  }
  return res
}

const results = []
let history = []
let passed = 0
let ran = 0
for (const [i, item] of QUESTIONS.entries()) {
  if (only && !only.includes(i + 1)) continue
  if (!item.thread || QUESTIONS[i - 1]?.thread !== item.thread) history = []
  stats.length = 0
  const t0 = Date.now()
  let r
  try {
    r = await askAi(item.q, history, item.ctx === 'messy' ? messyContext : context, { fetchImpl })
  } catch (e) {
    r = { text: `ERROR ${e.message}`, command: null }
  }
  const ms = Date.now() - t0
  const ok = !!item.check(r.text, r)
  history = [...history, { role: 'user', content: item.q }, { role: 'assistant', content: r.text }]
  ran++
  passed += ok
  const promptTokens = Math.max(0, ...stats.map((s) => s.prompt ?? 0))
  results.push({ n: i + 1, kind: item.kind, q: item.q, ok, text: r.text, command: r.command, notice: r.notice ?? null, plan: r.plan ? { view: r.plan.view, tools: r.plan.tools } : null, calls: stats.length, promptTokens, ms, steps: stats.map((s) => ({ ...s })) })
  console.log(`\n#${i + 1} [${item.kind}] ${ok ? 'PASS' : 'FAIL'}  (${(ms / 1000).toFixed(1)}s, ${stats.length} call(s), prompt ${promptTokens} tok)\n  Q: ${item.q}\n  A: ${r.text.replace(/\n/g, '\n     ')}${r.command ? `\n  CMD: ${r.command}` : ''}${r.notice ? `\n  NOTICE: ${r.notice}` : ''}`)
}
console.log(`\n== ${passed}/${ran} passed; avg ${(results.reduce((s, r) => s + r.ms, 0) / ran / 1000).toFixed(1)}s per question; max prompt ${Math.max(...results.map((r) => r.promptTokens))} tokens ==`)
// planner vs answer, averaged over every call. tok/s are per phase: "prompt" is reading the input, "generate" is writing the reply.
const all = results.flatMap((r) => r.steps)
for (const step of ['planner', 'answer']) {
  const c = all.filter((s) => s.step === step)
  if (!c.length) continue
  const avg = (k) => Math.round(c.reduce((a, s) => a + (s[k] ?? 0), 0) / c.length)
  console.log(`  ${step.padEnd(7)} ${c.length} calls: avg ${avg('ms')} ms = prompt ${avg('promptMs')} ms (${avg('prompt')} tok fresh, ${avg('promptTps')} tok/s) + generate ${avg('genMs')} ms (${avg('out')} tok, ${avg('genTps')} tok/s)`)
}
console.log(`  model(s): ${[...new Set(all.map((s) => s.model))].join(', ')}; model load time in total ${all.reduce((a, s) => a + s.loadMs, 0)} ms`)
if (outAt) writeFileSync(outAt, JSON.stringify(results, null, 1))
