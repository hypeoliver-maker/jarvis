import { useEffect, useMemo, useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { CLASS_META } from '../../core/config/portfolios.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { formatMoney, formatNumber } from '../../core/lib/format.js'
import { computeImport } from '../../core/lib/importApply.js'
import { localFileUrl } from './localImportClient.js'

const num = (n, d = 2) => (n == null ? '-' : formatNumber(n, { maximumFractionDigits: d }))

// Shows exactly what a CSV import would keep, and only saves after an explicit CONFIRM.
export default function CsvImportPreview({ file, onClose, onDone }) {
  const { filename, portfolioId } = file
  const { portfolios, profile, actions, feed } = usePortfolioContext()
  const current = portfolios.find((p) => p.id === portfolioId)
  const def = current
  const [snapshot, setSnapshot] = useState(false)
  const [state, setState] = useState({ status: 'loading', result: null, error: null })

  useEffect(() => {
    const ctrl = new AbortController()
    setState({ status: 'loading', result: null, error: null })
    fetch(localFileUrl(filename, current, profile.baseCurrency, { snapshot }), { signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!body) throw new Error(`Unexpected response (HTTP ${res.status}). Is npm run dev running?`)
        setState(body.ok ? { status: 'ready', result: body, error: null } : { status: 'error', result: body, error: body.error })
      })
      .catch((e) => e.name !== 'AbortError' && setState({ status: 'error', result: null, error: e.message }))
    return () => ctrl.abort()
  }, [filename, current, profile.baseCurrency, snapshot])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // What would be saved (cash converted to the base currency with the current FX rates, positions replaced, ...).
  const plan = useMemo(() => (state.result ? computeImport(state.result, current, feed.fx.toBase, profile.baseCurrency) : null), [state.result, current, feed.fx, profile.baseCurrency])
  const cash = plan?.cash ?? { has: false, base: 0, missing: [] }
  const approxFx = feed.fx.source === 'fallback' && Object.keys(state.result?.cashByCurrency ?? {}).some((c) => c !== profile.baseCurrency)

  const confirm = () => {
    actions.savePortfolio(portfolioId, { balances: plan.balances, holdings: plan.holdings })
    onDone?.(`Imported ${plan.holdings.length} position${plan.holdings.length === 1 ? '' : 's'} into ${def.name}.`)
    onClose()
  }

  const r = state.result
  const rep = r?.report

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/80 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={`Import preview for ${def.name}`}>
      <div className="w-full max-w-4xl border border-line-hi bg-panel" style={{ borderTop: `2px solid ${def.accent}` }}>
        <header className="flex items-center justify-between border-b border-line p-4">
          <div>
            <h2 className="text-sm uppercase tracking-widest" style={{ color: def.accent }}>Import · {def.name}</h2>
            <p className="text-xs text-ink-dim">data/{filename} · read and cleaned on this computer, nothing is saved until you confirm</p>
          </div>
          <button type="button" onClick={onClose} className="btn-hud p-1.5" aria-label="Close preview"><X size={16} /></button>
        </header>

        <div className="space-y-4 p-4">
          {state.status === 'loading' && <p className="text-xs text-ink-dim">Reading and cleaning the file...</p>}

          {state.status === 'error' && (
            <div role="alert" className="space-y-2 text-xs">
              <p className="text-loss">{state.error}</p>
              {state.result?.headersSeen?.length > 0 && <p className="text-ink-dim">Columns found: {state.result.headersSeen.join(' | ')}</p>}
              {rep?.warnings?.map((w) => <p key={w} className="text-warn">{w}</p>)}
            </div>
          )}

          {state.status === 'ready' && (
            <>
              <section className="glass-inner space-y-1 p-3 text-xs">
                <p className="flex items-center gap-2 text-gain"><ShieldCheck size={14} aria-hidden /> Only these columns were read - everything else was discarded</p>
                <p><span className="text-ink-dim">Kept: </span>{rep.keptColumns.map((c) => `${c.header} → ${c.field}`).join(' · ')}</p>
                <p><span className="text-ink-dim">Blocked as personal data: </span>{rep.blockedColumns.length ? <span className="text-warn">{rep.blockedColumns.join(', ')}</span> : 'none found'}</p>
                <p><span className="text-ink-dim">Ignored (not needed): </span>{rep.ignoredColumns.length ? rep.ignoredColumns.join(', ') : 'none'}</p>
                {rep.redactedCells > 0 && <p className="text-warn">{rep.redactedCells} cell(s) contained CPR/IBAN/e-mail/account-number-like text and were redacted.</p>}
                <p className="text-ink-dim">{rep.rowsRead} rows read · {rep.rowsKept} kept · {rep.skipped.length} skipped</p>
              </section>

              {rep.warnings.map((w) => <p key={w} className="text-xs text-warn">⚠ {w}</p>)}

              {r.rows.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead className="text-[10px] uppercase tracking-widest text-ink-dim">
                    <tr>
                      <th className="py-1 pr-3 font-normal">Name</th><th className="pr-3 font-normal">Ticker</th><th className="pr-3 font-normal">Class</th>
                      <th className="pr-3 text-right font-normal">Qty</th><th className="pr-3 text-right font-normal">Cost/unit</th><th className="pr-3 text-right font-normal">File value</th><th className="font-normal">Priced by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-arc/10">
                    {r.rows.map((p, i) => (
                      <tr key={i}>
                        <td className="py-1 pr-3 text-ink" title={p.notes.join('; ')}>{p.name}{p.notes.length > 0 && <span className="text-warn"> *</span>}</td>
                        <td className="pr-3">{p.ticker ?? '-'}</td>
                        <td className="pr-3" style={{ color: CLASS_META[p.assetClass].color }}>{CLASS_META[p.assetClass].label}</td>
                        <td className="pr-3 text-right tabular-nums">{num(p.quantity, 6)}</td>
                        <td className="pr-3 text-right tabular-nums">{p.avgCost != null ? `${num(p.avgCost)} ${p.currency}` : '-'}</td>
                        <td className="pr-3 text-right tabular-nums">{p.value != null ? `${num(p.value, 0)} ${p.valueCurrency}` : '-'}</td>
                        <td className={p.treatment === 'live' ? 'text-arc' : 'text-ink-dim'}>{p.treatment === 'live' ? 'live price' : 'file value'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {r.rows.some((p) => p.notes.length) && <p className="mt-1 text-[11px] text-warn">* {[...new Set(r.rows.flatMap((p) => p.notes))].join(' · ')}</p>}
              </div>
              )}

              {r.balancesBase && (
                <p className="text-xs">
                  <span className="text-ink-dim">Balances from the note: </span>
                  {Object.entries(r.balancesBase).map(([c, v]) => `${CLASS_META[c].label} ${formatMoney(v)}`).join(' · ')}
                </p>
              )}

              {cash.has && (
                <p className="text-xs">
                  <span className="text-ink-dim">Cash: </span>{Object.entries(r.cashByCurrency).map(([c, v]) => `${num(v, 0)} ${c}`).join(', ')} → <span className="text-ink">{formatMoney(cash.base)}</span>
                  {cash.missing.length > 0 && <span className="text-warn"> (no FX rate for {cash.missing.join(', ')} - not counted)</span>}
                  {approxFx && <span className="text-warn"> (approximate FX rates)</span>}
                </p>
              )}

              <label className="flex cursor-pointer items-start gap-2 text-xs">
                <input type="checkbox" checked={snapshot} onChange={(e) => setSnapshot(e.target.checked)} className="mt-0.5 accent-[var(--color-arc)]" />
                <span>
                  <span className="text-ink">Use the file's values instead of live prices</span>
                  <span className="block text-ink-dim">Every position becomes a fixed snapshot dated today. Handy if a ticker can't be priced live (unknown or wrongly guessed).</span>
                </span>
              </label>

              <p className="border-t border-line pt-3 text-xs text-ink-dim">
                Importing <span className="text-ink">replaces</span> the {plan.replacedPositions} position{plan.replacedPositions === 1 ? '' : 's'} in {def.name}
                {plan.replacedBalance > 0 && <> and resets its Stocks/ETFs/Crypto balances ({formatMoney(plan.replacedBalance)}) so nothing is counted twice</>}
                {cash.has ? '; cash is set from the file.' : '; cash stays as it is.'}
              </p>
            </>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-line p-4">
          <button type="button" onClick={onClose} className="border border-line-hi px-4 py-1.5 text-xs tracking-widest text-ink-dim hover:text-ink">CANCEL</button>
          <button type="button" onClick={confirm} disabled={state.status !== 'ready'} className="border border-arc bg-arc/10 px-4 py-1.5 text-xs tracking-widest text-arc hover:bg-arc/20 disabled:opacity-40">
            IMPORT
          </button>
        </footer>
      </div>
    </div>
  )
}
