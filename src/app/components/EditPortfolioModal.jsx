import { useEffect, useRef, useState } from 'react'
import { ASSET_CLASSES, CLASS_META, POSITION_CLASSES, PRICE_SOURCES } from '../../core/config/portfolios.js'
import { CURRENCIES } from '../../core/config/currencies.js'
import { parseAmount } from '../../core/lib/format.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'

const field = 'w-full border border-line-hi bg-void px-2 py-1.5 text-sm text-ink placeholder:text-ink-dim/50 focus:border-arc focus:outline-none'
const label = 'mb-1 block text-[11px] tracking-widest text-ink-dim'

const toDraft = (h) => ({
  id: h.id,
  providerId: h.providerId,
  name: h.name,
  assetClass: h.assetClass,
  source: h.source,
  currency: h.currency,
  quantity: String(h.quantity),
  manualPrice: h.manualPrice != null ? String(h.manualPrice) : '',
  // Not editable here, but carried through so an edit doesn't drop CSV-imported cost/snapshot data.
  avgCost: h.avgCost,
  importedAt: h.importedAt,
})

const blankDraft = (currency) => ({ id: crypto.randomUUID(), providerId: '', name: '', assetClass: 'stock', source: 'yahoo', currency, quantity: '', manualPrice: '' })

export default function EditPortfolioModal({ portfolio, onSave, onClose }) {
  const def = portfolio
  const { profile } = usePortfolioContext()
  const [balances, setBalances] = useState(() => Object.fromEntries(ASSET_CLASSES.map((c) => [c, portfolio.balances[c] ? String(portfolio.balances[c]) : ''])))
  const [rows, setRows] = useState(() => portfolio.holdings.map(toDraft))
  const [error, setError] = useState('')
  const firstRef = useRef(null)

  // Latest onClose via ref: the parent re-renders on every price tick, and we must not
  // re-run the focus effect (it would steal focus mid-typing).
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    firstRef.current?.focus()
    const onKey = (e) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const patchRow = (id, patch) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  const changeClass = (r, assetClass) => {
    // Crypto almost always means CoinGecko; move off Yahoo automatically, but respect a manual choice.
    const source = assetClass === 'crypto' && r.source === 'yahoo' ? 'coingecko' : assetClass !== 'crypto' && r.source === 'coingecko' ? 'yahoo' : r.source
    patchRow(r.id, { assetClass, source })
  }

  const submit = (e) => {
    e.preventDefault()

    const parsedBalances = {}
    for (const c of ASSET_CLASSES) {
      const v = parseAmount(balances[c])
      if (!Number.isFinite(v) || v < 0) return setError(`${CLASS_META[c].label}: enter a valid, non-negative amount.`)
      parsedBalances[c] = v
    }

    const holdings = []
    for (const [i, r] of rows.entries()) {
      const n = `Position ${i + 1}`
      if (!r.providerId.trim()) return setError(`${n}: ticker / coin id is required.`)
      const quantity = parseAmount(r.quantity)
      if (!Number.isFinite(quantity) || quantity <= 0) return setError(`${n}: quantity must be greater than 0.`)
      const manualPrice = parseAmount(r.manualPrice)
      if (r.source === 'manual' && (!Number.isFinite(manualPrice) || manualPrice <= 0)) return setError(`${n}: manual source needs a price.`)
      holdings.push({ ...r, quantity, manualPrice: r.source === 'manual' ? manualPrice : undefined })
    }

    onSave({ balances: parsedBalances, holdings })
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/75 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={`Edit ${portfolio.name}`}>
      <form onSubmit={submit} className="w-full max-w-3xl border border-line-hi bg-panel" style={{ borderTop: `2px solid ${def.accent}` }}>
        <header className="flex items-center justify-between border-b border-line p-4">
          <div>
            <h2 className="text-sm tracking-widest uppercase" style={{ color: def.accent }}>
              Edit · {portfolio.name}
            </h2>
            <p className="text-xs text-ink-dim">{def.note}</p>
          </div>
          <button type="button" onClick={onClose} className="text-xs tracking-widest text-ink-dim hover:text-arc" aria-label="Close">
            ESC ✕
          </button>
        </header>

        <section className="p-4">
          <h3 className="mb-3 text-xs tracking-widest text-arc">BALANCES · {profile.baseCurrency}</h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {ASSET_CLASSES.map((c, i) => (
              <div key={c}>
                <label className={label} htmlFor={`bal-${c}`}>
                  <span className="mr-1.5 inline-block h-2 w-2" style={{ background: CLASS_META[c].color }} />
                  {CLASS_META[c].label.toUpperCase()}
                </label>
                <input
                  ref={i === 0 ? firstRef : undefined}
                  id={`bal-${c}`}
                  className={`${field} tabular-nums`}
                  inputMode="decimal"
                  placeholder="0"
                  value={balances[c]}
                  onChange={(e) => setBalances({ ...balances, [c]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-ink-dim">Total value is the sum of these plus any live positions below. Type 12500, 12500.50 or 12.500,50.</p>
        </section>

        <section className="border-t border-line p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs tracking-widest text-arc">LIVE POSITIONS · OPTIONAL</h3>
            <button type="button" onClick={() => setRows((rs) => [...rs, blankDraft(profile.baseCurrency)])} className="border border-line-hi px-2 py-1 text-xs tracking-widest text-arc hover:border-arc">
              + ADD
            </button>
          </div>
          <p className="mb-3 text-[11px] text-ink-dim">
            Priced automatically and added on top of the balances above - don't enter the same money in both. Yahoo tickers: NVDA, NOVO-B.CO, VWCE.DE. CoinGecko ids: bitcoin, ethereum.
          </p>

          {rows.length === 0 && <p className="text-xs text-ink-dim">No live positions. Day change is only available for portfolios that have some.</p>}

          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={r.id} className="grid grid-cols-2 gap-2 border border-line p-3 sm:grid-cols-6">
                <div className="col-span-2">
                  <label className={label} htmlFor={`id-${r.id}`}>TICKER / COIN ID</label>
                  <input id={`id-${r.id}`} className={field} value={r.providerId} onChange={(e) => patchRow(r.id, { providerId: e.target.value })} placeholder={r.source === 'coingecko' ? 'bitcoin' : 'NVDA'} />
                </div>
                <div>
                  <label className={label} htmlFor={`cls-${r.id}`}>CLASS</label>
                  <select id={`cls-${r.id}`} className={field} value={r.assetClass} onChange={(e) => changeClass(r, e.target.value)}>
                    {POSITION_CLASSES.map((c) => <option key={c} value={c}>{CLASS_META[c].label}</option>)}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor={`src-${r.id}`}>SOURCE</label>
                  <select id={`src-${r.id}`} className={field} value={r.source} onChange={(e) => patchRow(r.id, { source: e.target.value })}>
                    {PRICE_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div>
                  <label className={label} htmlFor={`qty-${r.id}`}>QUANTITY</label>
                  <input id={`qty-${r.id}`} className={`${field} tabular-nums`} inputMode="decimal" value={r.quantity} onChange={(e) => patchRow(r.id, { quantity: e.target.value })} />
                </div>
                <div>
                  <label className={label} htmlFor={`cur-${r.id}`}>CURRENCY</label>
                  <select id={`cur-${r.id}`} className={field} value={r.currency} onChange={(e) => patchRow(r.id, { currency: e.target.value })}>
                    {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-3">
                  <label className={label} htmlFor={`nm-${r.id}`}>LABEL (OPTIONAL)</label>
                  <input id={`nm-${r.id}`} className={field} value={r.name} onChange={(e) => patchRow(r.id, { name: e.target.value })} />
                </div>
                {r.source === 'manual' && (
                  <div className="col-span-2">
                    <label className={label} htmlFor={`px-${r.id}`}>PRICE PER UNIT ({r.currency})</label>
                    <input id={`px-${r.id}`} className={`${field} tabular-nums`} inputMode="decimal" value={r.manualPrice} onChange={(e) => patchRow(r.id, { manualPrice: e.target.value })} />
                  </div>
                )}
                <div className="col-span-2 flex items-end justify-end sm:col-span-1 sm:col-start-6">
                  <button type="button" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} className="text-xs tracking-widest text-loss hover:underline" aria-label={`Remove position ${i + 1}`}>
                    REMOVE
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
          <p role="alert" className="min-h-4 text-xs text-loss">{error}</p>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="border border-line-hi px-4 py-1.5 text-xs tracking-widest text-ink-dim hover:text-ink">CANCEL</button>
            <button type="submit" className="border border-arc bg-arc/10 px-4 py-1.5 text-xs tracking-widest text-arc hover:bg-arc/20">SAVE</button>
          </div>
        </footer>
      </form>
    </div>
  )
}
