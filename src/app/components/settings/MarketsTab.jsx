import { useState } from 'react'
import { Clock, Flame, Newspaper, Plus, Rss, X } from 'lucide-react'
import { COMMODITIES, MAX_COMMODITIES } from '../../../core/config/commodities.js'
import { NEWS_SOURCES } from '../../../core/config/newsSources.js'
import { regionDefaults } from '../../../core/config/profile.js'
import { isValidTicker, normalizeTicker } from '../../../core/config/settings.js'
import { EXCHANGES } from '../../../core/lib/markets.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import FinnhubSettings from '../FinnhubSettings.jsx'
import { Chip, inputCls, Switch } from '../ui/Controls.jsx'
import Section from './Section.jsx'

const MAX_EXCHANGES = 8
const MAX_TICKERS = 40

function ExchangesSection() {
  const { settings, update } = useSettings()
  const on = new Set(settings.exchanges)
  const toggle = (id) => {
    const next = on.has(id) ? settings.exchanges.filter((x) => x !== id) : [...settings.exchanges, id]
    if (next.length <= MAX_EXCHANGES) update({ exchanges: EXCHANGES.map((e) => e.id).filter((x) => next.includes(x)) })
  }
  return (
    <Section icon={Clock} title="Exchanges" aside={<span className="text-ink-dim">{on.size}/{MAX_EXCHANGES}</span>}>
      <p className="text-[11px] leading-snug text-ink-dim">Shown in Market status with opening hours and countdowns (regular hours; holidays not included).</p>
      <div className="flex flex-wrap gap-1.5">
        {EXCHANGES.map((e) => (
          <Chip key={e.id} active={on.has(e.id)} onClick={() => toggle(e.id)}>
            {e.name}
          </Chip>
        ))}
      </div>
    </Section>
  )
}

function CommoditiesSection() {
  const { settings, update } = useSettings()
  const on = new Set(settings.commodities)
  const toggle = (id) => {
    const next = on.has(id) ? settings.commodities.filter((x) => x !== id) : [...settings.commodities, id]
    if (next.length <= MAX_COMMODITIES) update({ commodities: COMMODITIES.map((c) => c.id).filter((x) => next.includes(x)) })
  }
  const groups = [...new Set(COMMODITIES.map((c) => c.group))]
  return (
    <Section icon={Flame} title="Commodities" aside={<span className="text-ink-dim">{on.size}/{MAX_COMMODITIES}</span>}>
      <p className="text-[11px] leading-snug text-ink-dim">Live futures shown in the Commodities panel (USD). Big moves in these also feed the market-crash alerts.</p>
      {groups.map((g) => (
        <div key={g}>
          <p className="mb-1 text-[10px] uppercase tracking-[0.2em] text-ink-dim">{g}</p>
          <div className="flex flex-wrap gap-1.5">
            {COMMODITIES.filter((c) => c.group === g).map((c) => (
              <Chip key={c.id} active={on.has(c.id)} onClick={() => toggle(c.id)} title={`${c.name} (${c.symbol}) - USD per ${c.unit}`}>
                {c.short}
              </Chip>
            ))}
          </div>
        </div>
      ))}
    </Section>
  )
}

function WatchlistSection() {
  const { settings, update } = useSettings()
  const { profile } = usePortfolioContext()
  const [ticker, setTicker] = useState('')
  const [error, setError] = useState('')

  const add = (e) => {
    e.preventDefault()
    const t = normalizeTicker(ticker)
    if (!isValidTicker(t)) return setError('Use a Yahoo ticker such as AAPL or NOVO-B.CO.')
    if (settings.watchlist.includes(t)) return setError(`${t} is already on the list.`)
    if (settings.watchlist.length >= MAX_TICKERS) return setError(`Watchlist is limited to ${MAX_TICKERS} tickers.`)
    update({ watchlist: [...settings.watchlist, t] })
    setTicker('')
    setError('')
  }

  return (
    <Section icon={Rss} title="Watchlist · top movers" aside={<span className="text-ink-dim">{settings.watchlist.length}/{MAX_TICKERS}</span>}>
      <form onSubmit={add} className="flex gap-2">
        <input className={inputCls} value={ticker} onChange={(e) => setTicker(e.target.value)} placeholder="Add a Yahoo ticker: TSLA, SAP.DE, 7203.T…" aria-label="Add ticker" />
        <button type="submit" className="btn-hud shrink-0 px-2" aria-label="Add ticker">
          <Plus size={14} />
        </button>
      </form>
      {error && <p role="alert" className="text-[11px] text-loss">{error}</p>}
      <ul className="flex flex-wrap gap-1.5">
        {settings.watchlist.map((t) => (
          <li key={t} className="glass-inner flex items-center gap-1 px-1.5 py-0.5 text-[11px]">
            {t}
            <button type="button" onClick={() => update({ watchlist: settings.watchlist.filter((x) => x !== t) })} aria-label={`Remove ${t}`} className="text-ink-dim hover:text-loss">
              <X size={11} />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={() => update({ watchlist: regionDefaults(profile.baseCurrency).watchlist })} className="text-[11px] tracking-widest text-ink-dim hover:text-arc">
        RESTORE SUGGESTED LIST FOR {profile.baseCurrency}
      </button>
      <p className="text-[11px] leading-snug text-ink-dim">Your Yahoo-priced live positions are always included automatically.</p>
    </Section>
  )
}

export default function MarketsTab() {
  const { settings, update } = useSettings()
  return (
    <>
      <ExchangesSection />
      <CommoditiesSection />
      <WatchlistSection />
      <FinnhubSettings />
      <Section icon={Newspaper} title="News sources">
        {NEWS_SOURCES.map((s) => (
          <Switch key={s.id} label={s.name} checked={settings.newsSources[s.id]} onChange={(v) => update({ newsSources: { ...settings.newsSources, [s.id]: v } })} />
        ))}
      </Section>
    </>
  )
}
