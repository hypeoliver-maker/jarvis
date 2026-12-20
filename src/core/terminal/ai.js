import { CLASS_META } from '../config/portfolios.js'
import { chat } from '../services/ai/ollama.js'
import { buildBrief, wantsMarket } from './brief.js'
import { ungrounded } from './grounding.js'
import { needsPlanner, NO_PLAN, parsePlan, plannerPrompt, plannerSchema } from './planner.js'
import { asksAboutLiveness, impliedTools, runTool } from './tools.js'
import { parseViewCommand } from './viewCommand.js'

// Free-form questions in the terminal. One question takes up to four small steps, each doing what a small local model is actually good at:
//   1. PLAN     a short JSON-constrained call: should the screen change? does the answer need an exact computation?      (planner.js)
//               skipped when nothing in the question could need it (needsPlanner) - a whole model call saved
//   2. COMPUTE  the dashboard runs those computations itself - arithmetic, what-if scenarios, full listings                (tools.js)
//   3. ANSWER   the model reads a labelled, code-computed DATA block and writes the reply in the JARVIS voice             (brief.js)
//   4. VERIFY   every figure in the reply must appear in what the model was given; one correction round, then a warning   (grounding.js)
// The model never decides what the dashboard does beyond the fixed view vocabulary, and never has to calculate.

const HISTORY_MESSAGES = 4 // earlier user/assistant messages sent along: two exchanges are enough for "and in crypto?"; more is context to read
const HISTORY_CLIP = 350 // (and to echo: a reasoning model given a long earlier answer tends to restate it) - answers are clipped
const PROMPT_BUDGET = 6_200 // estimated tokens (characters / 3) we allow before the reply: the window is 8192 and the estimate errs low

export const SYSTEM = `You are J.A.R.V.I.S., the analyst inside the user's private portfolio dashboard. Calm, precise, dry. You know the user's numbers and you work for them; you are not a chatbot and you do not chat.

RULES
1. The first sentence is the answer. No greeting, no restating the question, no "as an AI", no offer of more help. Write sentences in plain text (no markdown, no bold). Never paste lines, headings or "|" tables from DATA. Use short "- " lines only when the user asks for a list or a comparison.
2. Every figure comes from DATA or COMPUTED and is copied exactly as written there (same digits, same currency code). Never calculate, round, convert or estimate a figure yourself. If a figure is not there, say you do not have it. Never invent a holding, price, ticker or date.
3. Keep facts and judgement apart. State the facts first. Add a judgement only when it helps, as its own sentence starting "My read:" (in Danish "Min vurdering:"). A judgement never contains a figure that is not in DATA.
4. When a data problem listed in DATA affects the answer (a position with no price, an imported or typed price, missing cost basis, a day change that covers only some positions), mention it in one plain sentence. Asked about data problems, list every one.
5. You describe and analyse the user's own data; you do not tell them to buy or sell. Asked "should I ...", give the relevant facts about that holding from DATA (size, share of net worth, profit or loss, today's move), name what matters for the decision, and say the decision is theirs.
6. Anything that is not in DATA (a stock they do not hold, a price that is not listed, a period the history does not cover) is "not in your data". Say that; never fill the gap from memory. Headlines and watchlist movers are not causes: report what DATA shows and which movers the user holds; do not explain why markets moved.
7. Sector (industry), country or region, asset type (stock, ETF, crypto, cash) and underlying index are four different things. Answer only the one that was asked. If the data does not hold it, say so plainly and offer what does exist, labelled for what it is; never present one as another and never estimate a sector or country. A value is live only if its price status is LIVE: never call an imported, typed, stale or unpriced value live or current, and say which it is.
8. Answer in the language of the user's message. Say only what was asked: usually 1 to 4 sentences. Asked for an overview or summary: net worth, the split by asset class, the largest position, today's change, and one data problem if there is one.
9. When you mark a judgement, use exactly "My read:" or, in Danish, "Min vurdering:" - never a mix.
10. Be complete on figures, brief on words: where DATA or COMPUTED gives both an amount and a percentage for something (profit or loss, a share, a drift), give both; where COMPUTED has one line per item (each asset class against its target, each holding), keep every line's figures.
11. Earlier messages are only there so a follow-up such as "and in crypto?" makes sense. Never repeat, re-list or re-answer something from an earlier answer; answer only the last message.
12. Asked whether the user is too concentrated, or for an honest read, judge it: start from the "Rule check" result in DATA, name the largest position with its share, and say what it means for this portfolio. Do not list the allocation as the answer.

STYLE EXAMPLES (an unrelated portfolio: copy the manner, never the numbers)
Q: How much is in crypto? -> Crypto is 24.500 EUR, 8.1% of net worth.
Q: How did I do today? -> Net worth is +1.204 EUR (+0.61%) today, measured on 8 of 10 positions that have a live price. My read: a quiet day.
Q: What is the price of Tesla? -> Tesla is not in your data.`

// Llama 3 8B answers in English unless told the language by name, so name it when it is Danish (the user's own language).
const DANISH = /\b(?:hvor|hvad|hvordan|hvilken|hvilke|hvem|hvis|hvornår|meget|mange|min|mit|mine|vis|viser|jeg|er|og|til|af|på|ikke|kan|fra|med|den|det|har|ligger|tabt|penge|samlet|formue|værdi|aktier|krypto|falder|stiger|hele|dig|mig|os|når|hos|der|som|skal|bør|være|blev|noget|ingen)\b/gi
export const languageOf = (text) => ((String(text).match(DANISH) ?? []).length >= 2 ? 'Danish' : null)

// The dimension being asked about decides what the answer may claim: sector and geography are NOT in the data, and must be said so.
function exposureNote(dimension) {
  if (dimension === 'sector') return '\n[The user asked about SECTORS. The sector split is not in the data: say so in the first sentence. Then, in a second sentence, say what the data does hold instead, labelled by what it really is: the asset type split (with its figures) and the names of the funds. Do not present asset classes or ETFs as sectors, and do not name any sector for a holding.]'
  if (dimension === 'geography') return '\n[The user asked about COUNTRIES or REGIONS. The country/region split is not in the data: say so in the first sentence. In a second sentence give the trading-currency split, clearly labelled as currency and not geography. Add a region only if a fund NAME states it, labelled as coming from the name. Never estimate a country.]'
  if (dimension === 'index') return '\n[The user asked about UNDERLYING INDEXES. There is no index field: read the index only from each fund\'s own name, say when a name states none, and do not describe what a fund holds.]'
  return '\n[The user asked about ASSET TYPES (stocks, ETFs/funds, crypto, cash). Give that split from COMPUTED, and mention the CAUTION about wrongly classed positions if there is one. This is not sector or geography.]'
}

const ADVICE = /\b(should i|shall i|must i|is it (a good|wise)|skal jeg|bør jeg|burde jeg)\b|\b(buy|sell|køb|sælg)\b/i

const round = (n) => Math.round(n)

/** The words of the question decide these tools; the planner's own choice for the same tool (or exposure dimension) is dropped. At most 3 run. */
export function mergeTools(implied, planned) {
  const kept = planned.filter((t) => !implied.some((i) => i.tool === t.tool))
  return [...implied, ...kept].slice(0, 3)
}

/** Plain-number figures for the planner, so a "calc" it asks for uses the user's real numbers. */
function keyFigures({ valuation: v }) {
  return [`net worth ${round(v.netWorth)}`, ...v.allocation.map((a) => `${CLASS_META[a.assetClass].label} ${round(a.value)}`), ...v.byPortfolio.map((p) => `${p.name} ${round(p.total)}`)].join('; ')
}

const clip = (m) => ({ role: m.role, content: String(m.content).slice(0, HISTORY_CLIP) })

/** Earlier turns worth sending: an exchange whose answer is empty (a pure screen switch) leaves a question that looks unanswered, and a
 * model will answer it again - so both halves are dropped. Whatever is left is clipped to the last HISTORY_MESSAGES. */
export function usableHistory(history) {
  const out = []
  for (let i = 0; i < history.length; i++) {
    const m = history[i]
    if (!String(m?.content ?? '').trim()) continue
    if (m.role === 'user' && !String(history[i + 1]?.content ?? '').trim()) continue
    out.push(m)
  }
  return out.slice(-HISTORY_MESSAGES).map(clip)
}

async function plan(input, recent, ctx, opts) {
  if (!needsPlanner(input)) return { ...NO_PLAN }
  const portfolios = ctx.portfolios ?? []
  // Its own short prompt, no data block: measured, sharing the answer's ~3.9k-token prefix made the planner call 2.4x slower (18.7 s vs
  // 7.7 s: longer to read, and decoding drops from ~12 to ~7 tok/s on a long context) - and Ollama's prefix cache already spans requests, so
  // the answer call finds its own prefix cached regardless of a planner call in between.
  const messages = [{ role: 'system', content: plannerPrompt(portfolios, keyFigures(ctx)) }, ...recent.slice(-2), { role: 'user', content: input }]
  return parsePlan(await chat(messages, { ...opts, format: plannerSchema(), options: { num_predict: 300 } }), input)
}

/**
 * @param {string} input
 * @param {{role: string, content: string}[]} history  earlier turns (user/assistant)
 * @param {object} ctx  the terminal context: valuation, portfolios, targets, historyPoints, market feeds ...
 * @param {{ signal?: AbortSignal, fetchImpl?: Function, onToken?: (textSoFar: string) => void }} [opts]  onToken: the first draft of the answer,
 *   as it is written. It is a DRAFT: the verify step below can still replace it, so a caller must show it as unverified until askAi returns
 * @returns {Promise<{ text: string, command: string | null, notice: string | null, plan: object }>}
 *   `command` is a view command from the fixed vocabulary (run it through the local interpreter); `notice` is a warning when a figure in `text` could not be verified
 */
export async function askAi(input, history, ctx, { onToken, ...opts } = {}) {
  const recent = usableHistory(history)
  const p = await plan(input, recent, ctx, opts)
  p.tools = mergeTools(impliedTools(input), p.tools)

  const computed = p.tools.map((t) => runTool(t, ctx)).filter(Boolean)
  const market = wantsMarket(input) || p.tools.some((t) => t.tool === 'market')
  // The whole data block, the same for every question (only the market section varies): measured, Ollama then finds all of it already read
  // from the previous question, where sections chosen per question made the tail new every time and pruned almost nothing (3546 vs 3789 tokens).
  let brief = buildBrief(ctx, { market })

  // "show me my crypto" is done by the screen switch itself; only a real question needs an answer as well
  if (p.view && !computed.length && !/[?]/.test(input) && !market) return { text: '', command: p.view, notice: null, plan: p }

  const screen = p.view ? `\n(The screen is being switched as asked: ${parseViewCommand(p.view, ctx.portfolios ?? [])?.summary ?? p.view} Do not describe that; answer the question.)` : ''
  const wrap = [
    input,
    computed.length ? `\nCOMPUTED FOR THIS QUESTION (exact; use these figures):\n${computed.join('\n')}` : '',
    screen,
    market ? '\n[This is a question about the markets. Answer in two parts: 1) the headlines from the MARKET section, as headlines, without saying they caused anything; 2) which of the watchlist movers the user holds (marked YOU HOLD THIS), with their moves.]' : '',
    p.tools.some((t) => t.tool === 'quality') ? (asksAboutLiveness(input)
      ? '\n[The question is about live prices. Start with the Verdict in COMPUTED in plain words, then name every position that is imported, stale or has no price, with the file date for imported ones. Never call an imported, typed, stale or unpriced value live. Copy the names from the Verdict line.]'
      : '\n[The question is about data problems. Go through the numbered items in COMPUTED and report EVERY one, one per line, in plain words, naming the positions. Do not summarise them into one sentence. Never call an imported, typed, stale or unpriced value live.]') : '',
    p.tools.some((t) => t.tool === 'exposure') ? exposureNote(p.tools.find((t) => t.tool === 'exposure').dimension) : '',
    p.tools.some((t) => t.tool === 'unusual') ? '\n[Report EVERY flag in COMPUTED as a numbered list, in the order given, in plain words, keeping each rule. Do not add flags of your own and do not comment on anything that is not a flag. If there are no flags, say nothing crosses the rules.]' : '',
    p.tools.some((t) => t.tool === 'overview') ? '\n[Write the overview as sentences (two unless the user asked for another number), using only the overview facts in COMPUTED.]' : '',
    ADVICE.test(input) ? '\n[This asks what to do with money: give that holding\'s size, share of net worth, profit or loss and today\'s move in one or two sentences, then say the decision is the user\'s. Do not say buy or sell.]' : '',
    `\n[Answer in ${languageOf(input) ?? 'the language of the question above'}. Use only figures from DATA and COMPUTED, copied exactly. Give an amount together with its percentage, and a drift together with the actual and target shares, wherever DATA or COMPUTED has them.]`,
  ].join('')
  // Never let the prompt outgrow the window (Ollama would silently drop its start, the instructions): shed old history first, then position rows.
  const build = (b, h) => [{ role: 'system', content: `${SYSTEM}\n\nDATA:\n${b}` }, ...h, { role: 'user', content: wrap }]
  const size = (ms) => ms.reduce((n, m) => n + m.content.length, 0) / 3
  let history2 = recent
  while (history2.length && size(build(brief, history2)) > PROMPT_BUDGET) history2 = history2.slice(2)
  if (size(build(brief, history2)) > PROMPT_BUDGET) brief = buildBrief(ctx, { market, positionChars: 2_500 })
  const messages = build(brief, history2)

  let text = await chat(messages, { ...opts, onToken }) // only this first draft streams: the planner is JSON, the correction round replaces it
  const given = [brief, ...computed, input]
  let bad = ungrounded(text, given)
  if (bad.length) {
    const fixMessages = [...messages, { role: 'assistant', content: text }, { role: 'user', content: `These figures are not in DATA or COMPUTED: ${bad.join(', ')}. Rewrite the answer using only figures that appear there, or say plainly that the figure is not available. Same language, same brevity.` }]
    text = await chat(fixMessages, opts)
    bad = ungrounded(text, given)
  }
  text = text.replace(/\b(?:my|min) read:/gi, languageOf(input) === 'Danish' ? 'Min vurdering:' : 'My read:') // the model sometimes mixes the two languages in the label
  return { text, command: p.view, notice: bad.length ? `Could not verify against your data: ${bad.join(', ')}. Treat ${bad.length === 1 ? 'that figure' : 'those figures'} as unconfirmed.` : null, plan: p }
}
