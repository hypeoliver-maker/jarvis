import { CLASS_META } from '../config/portfolios.js'
import { formatDuration } from '../lib/markets.js'
import { formatMoney, formatPct, formatShare, formatSigned } from '../lib/format.js'
import { rebalancePlan } from '../lib/rebalance.js'
import { parseViewCommand, VIEW_INTENT } from './viewCommand.js'

// Local command interpreter: keyword intents (English + Danish) answered from the app's real data.
// It is deliberately NOT an LLM - anything it can't map gets an honest "not recognised".
// Pure: takes text + a context snapshot, returns lines. A voice front-end can call the same function.

const INTENTS = [
  ['help', /^(help|hjælp|\?|commands)/],
  ['clear', /^(clear|cls|ryd)/],
  ['view', VIEW_INTENT], // before the keyword intents: "breakdown" switches the centre panel, "allocation" prints the split
  ['refresh', /(refresh|opdater|reload)/],
  ['settings', /(settings|indstilling)/],
  ['import', /^(import|upload|indlæs|indlaes)/],
  ['edit', /^(edit|rediger)\b/],
  ['rebalance', /(rebalanc|balancer|drift|target|mål)/],
  ['allocation', /(alloc|fordeling|split|breakdown)/],
  ['portfolios', /(portfolio|portef|account|konti)/],
  ['movers', /(mover|winner|loser|gainer|vinder|taber)/],
  ['news', /(news|nyhed|headline)/],
  ['events', /(event|earning|dividend|udbytte|regnskab)/],
  ['markets', /(market|marked|børs|exchange)/],
  ['today', /(today|i dag|day change|dagens|daily)/],
  ['networth', /(net ?worth|formue|worth|total|value|værdi|how much|hvor meget)/],
]

const out = (...lines) => lines.map((l) => (typeof l === 'string' ? { text: l } : l))
const tone = (n) => (n > 0 ? 'gain' : n < 0 ? 'loss' : undefined)

export function detectIntent(input) {
  const s = input.trim().toLowerCase()
  return INTENTS.find(([, re]) => re.test(s))?.[0] ?? null
}

const ACTIONS = new Set(['help', 'clear', 'view', 'refresh', 'settings', 'import', 'edit']) // these do something: always handled locally

/**
 * Local interpreter or the AI? A short phrase ("networth", "movers") or an action ("chart 1w", "edit savings") is answered instantly
 * here; a whole sentence ("how much of my money is in crypto?") is a question for the model, which has the data.
 * @returns {string | null} the local intent to run, or null when the text should go to the AI
 */
export function localIntent(input) {
  const intent = detectIntent(input)
  return intent && (ACTIONS.has(intent) || input.trim().split(/\s+/).length <= 4) ? intent : null
}

const HELP = [
  'Commands (English or Danish, free wording):',
  '  networth      total value + today\'s change',
  '  portfolios    all six accounts',
  '  today         day change per account',
  '  allocation    stocks / ETFs / crypto / cash split',
  '  rebalance     drift from your targets (Settings)',
  '  movers        top gainers & losers on your watchlist',
  '  news          latest headlines',
  '  events        upcoming earnings & dividends',
  '  markets       exchange open/closed',
  '  chart [1d|1w|1m|1y|all]         show the value chart in the centre panel',
  '  table [account] [stocks|etfs|crypto|cash] [sort value|day|pnl|name]',
  '                                  show every holding as a sortable table',
  '  breakdown [by class|account|holding]',
  '  edit <name>   open an account by name, e.g. "edit brokerage"',
  '  import        open the import wizard (CSV / paste)',
  '  refresh | settings | clear',
  'Anything else (any language) is sent to your local AI model via Ollama, which can also switch the centre panel for you.',
]

/** @returns {{ lines: {text, tone?}[], clear?: boolean }} */
export function runCommand(input, ctx) {
  const { valuation: v, movers, news, events, markets, targets, actions, portfolios } = ctx
  const intent = detectIntent(input)

  switch (intent) {
    case 'help':
      return { lines: out(...HELP) }

    case 'clear':
      return { lines: [], clear: true }

    case 'refresh':
      actions.refreshAll()
      return { lines: out('Refreshing prices, movers and headlines...') }

    case 'view': {
      const request = parseViewCommand(input, portfolios)
      actions.applyView(request.patch)
      return { lines: out({ text: request.summary, tone: 'arc' }) }
    }

    case 'settings':
      actions.openSettings()
      return { lines: out('Opening settings.') }

    case 'import':
      actions.openImport()
      return { lines: out('Opening the import wizard.') }

    case 'edit': {
      const q = input.trim().toLowerCase().replace(/^(edit|rediger)\s*/, '')
      const match = q && portfolios.find((p) => p.name.toLowerCase().includes(q) || p.id.includes(q.replace(/\s+/g, '-')))
      if (!match) return { lines: out({ text: `Which portfolio? ${portfolios.map((p) => p.name).join(', ')}`, tone: 'warn' }) }
      actions.openEditor(match.id)
      return { lines: out(`Editing ${match.name}.`) }
    }

    case 'networth':
      return {
        lines: out(
          { text: `Net worth: ${formatMoney(v.netWorth)}`, tone: 'arc' },
          v.liveCount > 0 ? { text: `Today: ${formatSigned(v.dayChange)} (${formatPct(v.dayChangePct)}) on live positions`, tone: tone(v.dayChange) } : 'Day change: no live positions.',
          v.unpricedCount ? { text: `${v.unpricedCount} position(s) unpriced - value understated.`, tone: 'warn' } : null,
        ).filter(Boolean),
      }

    case 'portfolios':
      return {
        lines: out(
          ...v.byPortfolio.map((p) => ({
            text: `${p.name.padEnd(15)} ${formatMoney(p.total).padStart(16)}  ${v.netWorth ? formatShare(p.total / v.netWorth).padStart(6) : '     -'}  ${p.dayChangePct != null ? formatPct(p.dayChangePct) : 'n/a'}`,
            tone: p.dayChangePct != null ? tone(p.dayChange) : undefined,
          })),
          { text: `${'TOTAL'.padEnd(15)} ${formatMoney(v.netWorth).padStart(16)}`, tone: 'arc' },
        ),
      }

    case 'today': {
      const live = v.byPortfolio.filter((p) => p.dayChangePct != null)
      if (!live.length) return { lines: out('No live positions, so there is no day change to report. Add some via EDIT.') }
      return {
        lines: out(
          ...live.map((p) => ({ text: `${p.name.padEnd(15)} ${formatSigned(p.dayChange).padStart(14)}  ${formatPct(p.dayChangePct)}`, tone: tone(p.dayChange) })),
          { text: `${'TOTAL'.padEnd(15)} ${formatSigned(v.dayChange).padStart(14)}  ${formatPct(v.dayChangePct)}`, tone: tone(v.dayChange) },
        ),
      }
    }

    case 'allocation':
      if (!v.netWorth) return { lines: out('Nothing to allocate yet - enter your balances first.') }
      return { lines: out(...v.allocation.map((a) => `${CLASS_META[a.assetClass].label.padEnd(8)} ${formatMoney(a.value).padStart(16)}  ${formatShare(a.weight).padStart(6)}`)) }

    case 'rebalance': {
      if (!targets) return { lines: out({ text: 'No target allocation set. Add percentages in Settings > Targets, then ask again.', tone: 'warn' }) }
      if (!targets.valid) return { lines: out({ text: `Targets sum to ${targets.sum}% - they must total 100%. Fix in Settings > Targets.`, tone: 'warn' }) }
      if (!v.netWorth) return { lines: out('Nothing to rebalance yet - enter your balances first.') }
      return {
        lines: out(
          ...rebalancePlan(v.allocation, v.netWorth, targets).map((r) => ({
            text: `${CLASS_META[r.assetClass].label.padEnd(8)} ${formatShare(r.actual).padStart(6)} vs ${formatShare(r.target).padStart(6)}  ${Math.abs(r.move) < 1 ? 'on target' : `${r.move > 0 ? 'add' : 'reduce'} ${formatMoney(Math.abs(r.move))}`}`,
            tone: Math.abs(r.drift) > 0.05 ? 'warn' : undefined,
          })),
          'Arithmetic on your own targets - not investment advice.',
        ),
      }
    }

    case 'movers': {
      const rows = movers.data?.rows ?? []
      if (!rows.length) return { lines: out(movers.status === 'loading' ? 'Quotes still loading...' : 'No quotes available.') }
      const fmt = (r) => ({ text: `${r.symbol.padEnd(12)} ${formatPct(r.changePct)}`, tone: tone(r.changePct) })
      return { lines: out('Gainers', ...rows.filter((r) => r.changePct > 0).slice(0, 3).map(fmt), 'Losers', ...rows.filter((r) => r.changePct < 0).slice(-3).reverse().map(fmt)) }
    }

    case 'news': {
      const items = (news.data?.items ?? []).slice(0, 6)
      return { lines: items.length ? out(...items.map((n) => `- ${n.title} (${n.source})`)) : out(news.status === 'loading' ? 'Headlines still loading...' : 'No headlines available.') }
    }

    case 'events': {
      const list = (events.data?.events ?? []).slice(0, 8)
      return { lines: list.length ? out(...list.map((e) => `${e.date}  ${e.symbol.padEnd(6)} ${e.kind}${e.detail ? ` - ${e.detail}` : ''}`)) : out('No upcoming events for your US-listed watchlist.') }
    }

    case 'markets':
      return {
        lines: out(
          ...markets.map((m) => ({ text: `${m.name.padEnd(18)} ${m.open ? 'OPEN  ' : 'CLOSED'}  ${m.open ? 'closes' : 'opens'} in ${formatDuration(m.minutesToChange)}`, tone: m.open ? 'gain' : undefined })),
          'Crypto             24/7',
        ),
      }

    default:
      return { lines: out({ text: `Not recognised: "${input.trim()}". Type help.`, tone: 'warn' }) }
  }
}
