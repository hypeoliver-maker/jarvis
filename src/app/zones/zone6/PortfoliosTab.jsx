import { useState } from 'react'
import { UploadCloud } from 'lucide-react'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useUi } from '../../context/UiContext.jsx'
import PortfolioCard from '../../components/PortfolioCard.jsx'

// Finnhub is only surfaced when something is wrong; its normal status lives in Settings.
function finnhubWarning({ hasKey, state }) {
  if (!hasKey) return null
  if (state.status === 'invalid') return { tone: 'text-loss', text: 'Finnhub key rejected - using Yahoo' }
  if (state.status === 'cooldown') return { tone: 'text-warn', text: `Finnhub rate-limited until ${new Date(state.cooldownUntil).toLocaleTimeString('en-GB')} - using Yahoo` }
  return null
}

export default function PortfoliosTab() {
  const { valuation, feed, finnhub } = usePortfolioContext()
  const { openEditor, openImport } = useUi()
  const [openId, setOpenId] = useState(null) // one portfolio expanded at a time
  const warning = finnhubWarning(finnhub)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-arc/10 px-3 py-1.5 text-[10px] tracking-widest text-ink-dim">
        <span className="truncate">
          {feed.lastUpdated ? `UPDATED ${new Date(feed.lastUpdated).toLocaleTimeString('en-GB')}` : 'AWAITING PRICES'}
        </span>
        <button type="button" onClick={openImport} className="btn-hud flex shrink-0 items-center gap-1.5 px-2 py-0.5" title="Import portfolios from CSV / pasted data">
          <UploadCloud size={11} aria-hidden /> IMPORT
        </button>
      </div>
      {warning && <p className={`border-b border-arc/10 px-3 py-1 text-[10px] ${warning.tone}`}>{warning.text}</p>}

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {valuation.byPortfolio.map((p) => (
          <PortfolioCard key={p.id} data={p} netWorth={valuation.netWorth} open={openId === p.id} onToggle={() => setOpenId((id) => (id === p.id ? null : p.id))} onEdit={() => openEditor(p.id)} />
        ))}
      </div>
    </div>
  )
}
