import { useCallback, useEffect, useRef, useState } from 'react'
import { useMarketData } from '../context/MarketDataContext.jsx'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { useUi } from '../context/UiContext.jsx'
import { useView } from '../context/ViewContext.jsx'
import { activity } from '../../core/lib/activity.js'
import { marketStatus } from '../../core/lib/markets.js'
import { parseTargets } from '../../core/lib/rebalance.js'
import { askAi } from '../../core/terminal/ai.js'
import { detectIntent, localIntent, runCommand } from '../../core/terminal/commands.js'
import { AiError, warmModel } from '../../core/services/ai/ollama.js'

const BANNER = [
  { text: 'JARVIS command interface online.', tone: 'arc' },
  { text: 'Type "help" for commands - anything else goes to your local AI model (Ollama), which answers from your own data.' },
]

/**
 * Terminal state + a `submit(text)` entry point. Anything that produces text - the keyboard
 * today, a Web Speech transcript later - only has to call submit().
 */
export function useTerminal() {
  const { valuation, portfolios, history: netWorthHistory, feed } = usePortfolioContext()
  const { movers, news, events, refreshAll } = useMarketData()
  const { settings } = useSettings()
  const { openEditor, setSettingsOpen, openImport } = useUi()
  const { actions: viewActions } = useView()
  const { applyView } = viewActions

  const [lines, setLines] = useState(BANNER)
  const past = useRef([])
  const turns = useRef([]) // earlier questions and answers, sent along to the model
  const pending = useRef(null) // AbortController of the question being answered

  // Load the local model while the user is still looking at the dashboard, so the first question is not the one that pays for it.
  useEffect(() => void warmModel(), [])

  const submit = useCallback(
    (text) => {
      const input = text.trim()
      if (!input) return
      past.current.push(input)
      activity.pulse('ANALYZING')
      const ctx = {
        valuation,
        portfolios,
        movers,
        news,
        events,
        markets: marketStatus(new Date()),
        historyPoints: netWorthHistory.points,
        feed: { status: feed.status, lastUpdated: feed.lastUpdated, fxSource: feed.fx?.source },
        now: Date.now(),
        targets: parseTargets(settings.targets),
        actions: { refreshAll, openEditor, openSettings: () => setSettingsOpen(true), openImport, applyView },
      }
      const echo = { text: `> ${input}`, tone: 'input' }

      if (localIntent(input)) {
        const result = runCommand(input, ctx)
        setLines((cur) => [...(result.clear ? [] : cur), ...(result.clear ? [] : [echo]), ...result.lines].slice(-300))
        return
      }

      // Free-form: ask the local AI model. A newer question cancels an unanswered older one.
      pending.current?.abort()
      const ctrl = (pending.current = new AbortController())
      const wait = { text: 'JARVIS is thinking...' }
      let shown = wait // the line standing in for the answer: the wait notice, then the draft as it is written, then the verified answer
      const swap = (lines) => setLines((cur) => cur.flatMap((l) => (l === shown ? lines : [l])).slice(-300))
      // The draft shows in the plain (dim) tone: it has not been checked against the data yet. The final answer replaces it in the
      // accent tone once it has - and if a figure fails the check, the corrected text replaces the draft.
      const onToken = (soFar) => {
        const prev = shown
        shown = { text: soFar }
        const next = shown
        setLines((cur) => cur.flatMap((l) => (l === prev ? [next] : [l])).slice(-300))
      }
      setLines((cur) => [...cur, echo, wait].slice(-300))
      askAi(input, turns.current, ctx, { signal: ctrl.signal, onToken })
        .then(({ text: answer, command, notice }) => {
          if (answer) turns.current = [...turns.current, { role: 'user', content: input }, { role: 'assistant', content: answer }].slice(-12) // a pure screen switch says nothing worth remembering
          swap([...(answer ? [{ text: answer, tone: 'arc' }] : command ? [] : [{ text: '(no answer)' }]), ...(notice ? [{ text: `! ${notice}`, tone: 'warn' }] : []), ...(command ? runCommand(command, ctx).lines : [])])
        })
        .catch((e) => {
          // no AI: a question the keyword interpreter half-understands still gets its fixed answer
          const fallback = detectIntent(input) ? runCommand(input, ctx).lines : []
          swap(ctrl.signal.aborted ? [] : [{ text: e instanceof AiError ? e.message : `AI error: ${e.message}`, tone: 'warn' }, ...fallback])
        })
    },
    [valuation, portfolios, feed.status, feed.lastUpdated, feed.fx, netWorthHistory.points, movers, news, events, settings.targets, refreshAll, openEditor, setSettingsOpen, openImport, applyView],
  )

  return { lines, submit, history: past }
}
