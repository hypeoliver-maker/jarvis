import { EXPOSURE_DIMENSIONS, TOOL_NAMES } from './tools.js'

// Step 1 of a question: a short, JSON-constrained call that decides (a) does the user want to SEE something on the dashboard, and
// (b) does the answer need an exact computation first. The reply is forced into a schema (Ollama structured output), so it cannot be
// malformed or name a tool that does not exist. What the screen should show is NOT left to the model beyond chart / table / breakdown:
// the details (account, asset class, sort, range) are read from the user's own words by the existing view-command parser.

const SHOW = ['none', 'chart', 'table', 'breakdown']

/** The user must actually ask to see something: the model's "show" is a second opinion, never the only one. */
const ASKS_TO_SEE = /\b(show|see|view|open|display|switch|look|chart|graph|plot|table|breakdown|vis|se|åbn|skift|tabel|graf|diagram)\b/i

/**
 * Does this question need the model's routing step at all? The planner only ever adds three things: a screen switch (which parsePlan
 * honours only when ASKS_TO_SEE also matches), and the tools that need parameters read out of the wording - a what-if (scenario), an
 * added or withdrawn amount (deposit), arithmetic (calc), a listing or a best/worst ranking (holdings), a whole-portfolio summary
 * (overview). Everything else (exposure, quality, unusual, market) is decided by words in tools.js / brief.js before the planner is
 * consulted. So a plain question with none of those signals would get `{show: none, tools: []}` back - a model call (~9 s on a 20B
 * model at ~12 tok/s, measured: 22 of the 28 evaluation questions got nothing from it) that changes nothing. The list is broad on
 * purpose: a doubtful question still goes to the planner, this only skips the clear "just answer it" ones.
 */
const PLAN_WORDS = [
  'what if', 'what happens', 'hvad hvis', 'hvis', 'if', 'would', 'ville', 'fall', 'drop', 'rise', 'grow', 'crash', 'increase', 'decrease', 'stiger', 'falder', 'lose', 'gain', // what-if
  'add', 'deposit', 'invest', 'withdraw', 'put in', 'top up', 'tilføj', 'indsæt', 'indbetal', 'hæv', 'invester', // money in or out
  'list', 'everything', 'all my', 'all of my', 'all the', 'contents', 'inside', 'what is in', "what's in", 'hvad er der', 'indhold', 'alt', 'alle', 'holdings', 'positions', 'positioner', // listings
  'best', 'worst', 'top', 'bottom', 'biggest', 'largest', 'smallest', 'highest', 'lowest', 'rank', 'sort', 'sorted', 'order', 'bedste', 'dårligste', 'største', 'mindste', 'højeste', 'laveste', 'sorter', // rankings
  'summary', 'summarize', 'summarise', 'overview', 'explain', 'describe', 'oversigt', 'opsummer', 'forklar', 'beskriv', // whole-portfolio summary
  'calculate', 'compute', 'percent', 'share of', 'beregn', 'procent', // arithmetic
]
// A digit or % anywhere, a "show me" verb, or one of the words above as a whole word (Unicode-aware: \b does not see å/æ/ø).
const PLAN_SIGNALS = new RegExp(`\\d|%|${ASKS_TO_SEE.source}|(?<![\\p{L}])(?:${PLAN_WORDS.join('|')})(?![\\p{L}])`, 'iu')

export const needsPlanner = (input) => PLAN_SIGNALS.test(String(input ?? ''))

/** What the planner would have said for a question that does not need it: no screen switch, no tools. */
export const NO_PLAN = Object.freeze({ view: null, tools: [], intent: '' })

export function plannerSchema() {
  return {
    type: 'object',
    properties: {
      intent: { type: 'string', description: 'one short sentence: what the user wants' },
      show: { type: 'string', enum: SHOW },
      tools: {
        type: 'array',
        maxItems: 3,
        items: {
          type: 'object',
          properties: { tool: { type: 'string', enum: TOOL_NAMES }, target: { type: 'string' }, change_pct: { type: 'number' }, amount: { type: 'number' }, expression: { type: 'string' }, sort: { type: 'string', enum: ['value', 'day', 'pnl'] }, dimension: { type: 'string', enum: EXPOSURE_DIMENSIONS }, order: { type: 'string', enum: ['high', 'low'] } },
          required: ['tool'],
        },
      },
    },
    required: ['intent', 'show', 'tools'],
  }
}

export function plannerPrompt(portfolios, figures = '') {
  const a = portfolios[0]?.name ?? 'Savings'
  return `You route questions about a personal portfolio dashboard. Reply with JSON only.
- intent: one short sentence.
- show: "none" for a question or analysis (the usual case). "chart", "table" or "breakdown" ONLY when the user asks to see, show, open or switch to one of them on screen.
- tools: exact computations to run BEFORE answering. Usually empty: shares, totals per account or class, P&L, day changes, history and target drift are ALREADY in the data and need no tool.
  scenario = "what if / what happens if something rises or falls N%": target is an asset class (stock, etf, crypto, cash), an account name, a holding name, or "all"; change_pct is signed (-30 = falls 30%).
  deposit = "what if I add / put in / invest / withdraw an amount": target as for scenario, amount = a plain number (negative to withdraw). The result gives the new value, share and net worth.
  calc = other arithmetic the data does not already contain: expression of plain numbers only (digits and a decimal point) with + - * / ( ) %. Never put names in an expression.
  holdings = list the rows of ONE account, asset class or holding: target. Add sort (value = size, day = today's move, pnl = profit since purchase) and order (high or low) when the user asks for the best, worst, biggest, smallest, top or bottom rows of an asset class or account. NOT for questions about accounts as a whole (which account is biggest, an account's total or share): those are already in the data.
  overview = the user asks for a summary, overview or explanation of the whole portfolio.
  exposure = what the portfolio is exposed to. dimension is exactly one of: sector (industries: technology, healthcare, energy ...), geography (countries or regions), asset_type (stocks / ETFs / crypto / cash), index (which index a fund tracks). These are four DIFFERENT things: ETFs are an asset type, not a sector.
  unusual = the user asks whether anything is unusual, odd, wrong, notable or needs attention.
  quality = the user asks about data problems, missing or wrong prices, whether prices are live, imported or stale, or whether the numbers can be trusted.
  market = the question is about news, headlines, watchlist movers, upcoming events, exchanges or "what is happening".
Accounts: ${portfolios.map((p) => p.name).join('; ')}.
${figures ? `Key figures (plain numbers, use these in calc): ${figures}
` : ''}Examples:
"what is my net worth?" -> {"intent":"asks for net worth","show":"none","tools":[]}
"what would I lose if crypto fell 30%?" -> {"intent":"scenario on crypto","show":"none","tools":[{"tool":"scenario","target":"crypto","change_pct":-30}]}
"hvad hvis ${a} stiger 10%?" -> {"intent":"scenario on an account","show":"none","tools":[{"tool":"scenario","target":"${a}","change_pct":10}]}
"what is in ${a}?" -> {"intent":"lists an account","show":"none","tools":[{"tool":"holdings","target":"${a}"}]}
"which ETF has performed best since I bought it?" -> {"intent":"best ETF by profit","show":"none","tools":[{"tool":"holdings","target":"etf","sort":"pnl","order":"high"}]}
"I want to see my crypto sorted by size" -> {"intent":"wants a table","show":"table","tools":[]}
"show the last month" -> {"intent":"wants a chart","show":"chart","tools":[]}
"which holdings moved my net worth today?" -> {"intent":"analysis of today's change","show":"none","tools":[]}
"which account is the biggest?" -> {"intent":"compares accounts","show":"none","tools":[]}
"do I own any Apple?" -> {"intent":"looks for a holding","show":"none","tools":[]}
"what is happening in the markets today?" -> {"intent":"market news","show":"none","tools":[{"tool":"market"}]}
"explain my portfolio in two sentences" -> {"intent":"portfolio summary","show":"none","tools":[{"tool":"overview"}]}
"what sectors am I exposed to?" -> {"intent":"sector exposure","show":"none","tools":[{"tool":"exposure","dimension":"sector"}]}
"which countries am I invested in?" -> {"intent":"geographic exposure","show":"none","tools":[{"tool":"exposure","dimension":"geography"}]}
"which asset types do I hold?" -> {"intent":"asset type split","show":"none","tools":[{"tool":"exposure","dimension":"asset_type"}]}
"is anything unusual right now?" -> {"intent":"anomaly check","show":"none","tools":[{"tool":"unusual"}]}
"are all my prices live?" -> {"intent":"price freshness","show":"none","tools":[{"tool":"quality"}]}
"can I trust these numbers?" -> {"intent":"data reliability","show":"none","tools":[{"tool":"quality"}]}
"if I add 50000 to ETFs, what share would ETFs be?" -> {"intent":"adds money to ETFs","show":"none","tools":[{"tool":"deposit","target":"etf","amount":50000}]}
"what is 3% of my ETFs?" (with ETFs 1000000) -> {"intent":"arithmetic","show":"none","tools":[{"tool":"calc","expression":"1000000 * 3%"}]}`
}

/**
 * @param {string} raw    the planner's reply (should be JSON)
 * @param {string} input  the user's question
 * @returns {{ view: string | null, tools: object[], intent: string }}
 *   `view` = a command for the local interpreter ("table <the user's own words>"), which reads account / class / sort out of them; anything unreadable
 *   becomes "no view, no tools"
 */
export function parsePlan(raw, input = '') {
  let p
  try {
    p = JSON.parse(raw)
  } catch {
    return { view: null, tools: [], intent: '' }
  }
  if (!p || typeof p !== 'object') return { view: null, tools: [], intent: '' }

  const view = ['chart', 'table', 'breakdown'].includes(p.show) && ASKS_TO_SEE.test(input) ? `${p.show} ${input.trim()}` : null
  const tools = (Array.isArray(p.tools) ? p.tools : []).filter((t) => t && TOOL_NAMES.includes(t.tool)).slice(0, 3).map((t) => ({
    tool: t.tool,
    ...(typeof t.target === 'string' && { target: t.target.slice(0, 80) }),
    ...(Number.isFinite(t.change_pct) && { change_pct: t.change_pct }),
    ...(Number.isFinite(t.amount) && { amount: t.amount }),
    ...(typeof t.expression === 'string' && { expression: t.expression.slice(0, 200) }),
    ...(['value', 'day', 'pnl'].includes(t.sort) && { sort: t.sort }),
    ...(['high', 'low'].includes(t.order) && { order: t.order }),
    ...(EXPOSURE_DIMENSIONS.includes(t.dimension) && { dimension: t.dimension }),
  }))
  return { view, tools, intent: typeof p.intent === 'string' ? p.intent.slice(0, 120) : '' }
}
