import { useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, KeyRound, Trash2 } from 'lucide-react'
import { platform } from '../../platform/index.js'
import { useFinnhub } from '../hooks/useFinnhub.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { useSettings } from '../context/SettingsContext.jsx'
import { finnhub } from '../../core/services/finnhub/client.js'
import { finnhubKey, maskKey } from '../../core/services/finnhub/keyStore.js'
import { toFinnhubSymbol } from '../../core/services/finnhub/symbols.js'
import { FINNHUB } from '../../core/config/finnhub.js'
import Section from './settings/Section.jsx'

const inputCls = 'w-full border border-line-hi bg-void px-2 py-1.5 text-xs text-ink placeholder:text-ink-dim/50 focus:border-arc focus:outline-none'

const STATUS = {
  nokey: { label: 'NO KEY', cls: 'text-ink-dim' },
  ok: { label: 'ACTIVE', cls: 'text-gain' },
  invalid: { label: 'KEY REJECTED', cls: 'text-loss' },
  cooldown: { label: 'RATE-LIMITED', cls: 'text-warn' },
}

export default function FinnhubSettings() {
  const { key, hasKey, state } = useFinnhub()
  const { portfolios } = usePortfolioContext()
  const { settings } = useSettings()
  const [draft, setDraft] = useState('')
  const [reveal, setReveal] = useState(false)
  const [result, setResult] = useState(null) // { ok, message }
  const [busy, setBusy] = useState(false)
  const abort = useRef(null)

  // Calls per minute the current holdings + refresh interval will cost (one /quote per US ticker).
  const usTickers = useMemo(
    () => new Set(portfolios.flatMap((p) => p.holdings).filter((h) => h.source === 'yahoo').map((h) => toFinnhubSymbol(h.providerId)).filter(Boolean)).size,
    [portfolios],
  )
  const perMinute = Math.ceil((usTickers * 60) / settings.refreshSec)
  const st = STATUS[state.status]

  const save = () => {
    try {
      finnhubKey.set(draft)
      setDraft('')
      setReveal(false)
      setResult({ ok: true, message: `Saved on ${platform.storageLabel}. Prices are refreshing.` })
    } catch (e) {
      setResult({ ok: false, message: e.message })
    }
  }

  const test = async () => {
    abort.current?.abort()
    abort.current = new AbortController()
    setBusy(true)
    setResult(null)
    setResult(await finnhub.testKey(draft.trim() || key, { signal: abort.current.signal }))
    setBusy(false)
  }

  const remove = () => {
    finnhubKey.clear()
    setDraft('')
    setResult({ ok: true, message: 'Key removed. Prices come from Yahoo.' })
  }

  return (
    <Section icon={KeyRound} title="Finnhub API key" aside={<span className={st.cls}>{st.label}</span>}>
      <div className="space-y-3">
        {hasKey && (
          <p className="text-xs text-ink-dim">
            Saved key: <span className="tabular-nums text-ink">{maskKey(key)}</span>
          </p>
        )}

        <div>
          <label htmlFor="finnhub-key" className="text-[11px] tracking-widest text-ink-dim">
            {hasKey ? 'REPLACE KEY' : 'PASTE KEY'}
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="finnhub-key"
              type={reveal ? 'text' : 'password'}
              className={inputCls}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && draft && save()}
              placeholder="Finnhub API key"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" onClick={() => setReveal((v) => !v)} className="btn-hud shrink-0 px-2" aria-label={reveal ? 'Hide key' : 'Show key'}>
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={save} disabled={!draft.trim()} className="btn-hud px-3 py-1.5 text-xs tracking-widest disabled:opacity-40">
            SAVE
          </button>
          <button type="button" onClick={test} disabled={busy || (!draft.trim() && !hasKey)} className="btn-hud px-3 py-1.5 text-xs tracking-widest disabled:opacity-40">
            {busy ? 'TESTING...' : draft.trim() ? 'TEST THIS KEY' : 'TEST SAVED KEY'}
          </button>
          {hasKey && (
            <button type="button" onClick={remove} className="flex items-center gap-1.5 border border-loss/40 px-3 py-1.5 text-xs tracking-widest text-loss hover:bg-loss/10">
              <Trash2 size={13} /> REMOVE
            </button>
          )}
        </div>

        {result && (
          <p role="status" className={`text-xs ${result.ok ? 'text-gain' : 'text-loss'}`}>
            {result.message}
          </p>
        )}
        {state.lastError && state.status !== 'ok' && <p className="text-xs text-warn">Last error: {state.lastError}</p>}

        <div className="space-y-1 text-[11px] leading-relaxed text-ink-dim">
          <p>
            Used for live quotes of your <span className="text-ink">US-listed</span> stocks and ETFs. Anything Finnhub can't serve (Danish/European tickers, crypto) falls back to Yahoo/CoinGecko automatically.
          </p>
          <p className={perMinute > FINNHUB.maxPerMinute ? 'text-warn' : ''}>
            Current cost: {usTickers} US ticker{usTickers === 1 ? '' : 's'} at a {settings.refreshSec}s refresh ≈ {perMinute} call{perMinute === 1 ? '' : 's'}/min.
            {perMinute > FINNHUB.maxPerMinute && ` Over the ${FINNHUB.maxPerMinute}/min cap - the excess is fetched from Yahoo instead.`} The free plan allows 60/min; JARVIS caps itself at {FINNHUB.maxPerMinute}, caches for {FINNHUB.cacheTtlMs / 1000}s and pauses while the tab is hidden.
          </p>
          <p>{platform.isDesktop ? "The key is encrypted with your operating system's credential store" : "The key is stored unencrypted in this browser's localStorage"} and is not included in exports. Get a free key at finnhub.io.</p>
        </div>
      </div>
    </Section>
  )
}
