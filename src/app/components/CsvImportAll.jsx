import { useEffect, useMemo, useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import { formatMoney } from '../../core/lib/format.js'
import { computeImport, estimateValueBase } from '../../core/lib/importApply.js'
import { localFileUrl } from './localImportClient.js'

// One combined preview + one confirmation for every chosen data/ file. Each file is still
// read, cleaned and (for tickers) checked on the server before anything is shown here.
// `files` = [{ filename, portfolioId }], one file per account.
export default function CsvImportAll({ files, onClose, onDone }) {
  const { portfolios, profile, actions, feed } = usePortfolioContext()
  const [results, setResults] = useState(null) // { [id]: { status, result?, error? } }
  // The parent builds a new array each render; key the fetch on the ids so price ticks don't re-run it.
  const filesKey = JSON.stringify(files.map((f) => [f.filename, f.portfolioId]))

  useEffect(() => {
    const ctrl = new AbortController()
    Promise.all(
      JSON.parse(filesKey).map(async ([filename, id]) => {
        const f = { portfolioId: id }
        try {
          const res = await fetch(localFileUrl(filename, portfolios.find((p) => p.id === id), profile.baseCurrency), { signal: ctrl.signal })
          const body = await res.json()
          return [f.portfolioId, body.ok ? { status: 'ready', result: body } : { status: 'error', error: body.error }]
        } catch (e) {
          return [f.portfolioId, { status: 'error', error: e.name === 'AbortError' ? 'cancelled' : e.message }]
        }
      }),
    ).then((entries) => !ctrl.signal.aborted && setResults(Object.fromEntries(entries)))
    return () => ctrl.abort()
  }, [filesKey]) // portfolios / profile are read once when the dialog opens

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows = useMemo(
    () =>
      files.map((f) => {
        const r = results?.[f.portfolioId]
        const current = portfolios.find((p) => p.id === f.portfolioId)
        return { ...f, current, state: r, plan: r?.status === 'ready' ? computeImport(r.result, current, feed.fx.toBase, profile.baseCurrency) : null }
      }),
    [files, results, portfolios, feed.fx, profile.baseCurrency],
  )
  const importable = rows.filter((r) => r.plan)
  const approxFx = feed.fx.source === 'fallback'

  const confirm = () => {
    for (const r of importable) actions.savePortfolio(r.portfolioId, { balances: r.plan.balances, holdings: r.plan.holdings })
    onDone?.(`Imported ${importable.length} portfolio${importable.length === 1 ? '' : 's'}: ${importable.map((r) => r.current.name).join(', ')}.`)
    onClose()
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-black/80 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Import all portfolios">
      <div className="w-full max-w-3xl border border-line-hi bg-panel" style={{ borderTop: '2px solid var(--color-arc)' }}>
        <header className="flex items-center justify-between border-b border-line p-4">
          <div>
            <h2 className="text-sm uppercase tracking-widest text-arc">Import all · {files.length} files</h2>
            <p className="flex items-center gap-1.5 text-xs text-ink-dim"><ShieldCheck size={13} className="text-gain" aria-hidden /> each file is cleaned on this computer first - nothing is saved until you confirm</p>
          </div>
          <button type="button" onClick={onClose} className="btn-hud p-1.5" aria-label="Close"><X size={16} /></button>
        </header>

        <div className="p-4">
          {!results && <p className="text-xs text-ink-dim">Reading, cleaning and checking tickers...</p>}
          {results && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs">
                <thead className="text-[10px] uppercase tracking-widest text-ink-dim">
                  <tr>
                    <th className="py-1 pr-3 font-normal">Portfolio</th><th className="pr-3 font-normal">Will contain</th>
                    <th className="pr-3 text-right font-normal">≈ value (file)</th><th className="pr-3 text-right font-normal">Replaces</th><th className="font-normal">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-arc/10">
                  {rows.map((r) => {
                    const def = r.current
                    const res = r.state?.result
                    if (!r.plan) {
                      return (
                        <tr key={r.portfolioId}>
                          <td className="py-1.5 pr-3" style={{ color: def.accent }}>{def.name}</td>
                          <td colSpan={4} className="text-loss">{r.state?.error ?? 'failed'}</td>
                        </tr>
                      )
                    }
                    const live = res.rows.filter((p) => p.treatment === 'live').length
                    const snap = res.rows.length - live
                    const warnings = res.report.warnings.length + res.report.skipped.length
                    return (
                      <tr key={r.portfolioId}>
                        <td className="py-1.5 pr-3" style={{ color: def.accent }}>{def.name}</td>
                        <td className="pr-3">
                          {res.kind === 'note' ? 'balance from a text note' : (
                            <>
                              {res.rows.length} position{res.rows.length === 1 ? '' : 's'}
                              <span className="text-ink-dim"> ({live} live{snap ? `, ${snap} snapshot` : ''})</span>
                            </>
                          )}
                          {r.plan.cash.has && <span className="text-ink-dim"> + cash</span>}
                        </td>
                        <td className="pr-3 text-right tabular-nums">{formatMoney(estimateValueBase(res, feed.fx.toBase, profile.baseCurrency))}</td>
                        <td className="pr-3 text-right text-ink-dim">{r.plan.replacedPositions} pos{r.plan.replacedBalance > 0 ? ` + ${formatMoney(r.plan.replacedBalance)}` : ''}</td>
                        <td className={warnings ? 'text-warn' : 'text-ink-dim'}>{warnings ? `${warnings} note${warnings === 1 ? '' : 's'} - see PREVIEW` : '-'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {approxFx && <p className="mt-2 text-[11px] text-warn">Live FX rates are unavailable - amounts in other currencies use approximate rates.</p>}
              <p className="mt-3 border-t border-line pt-3 text-xs text-ink-dim">
                Importing replaces the positions of each listed portfolio and zeroes its hand-typed Stocks/ETFs/Crypto balances, so nothing is counted twice. Positions with a verified ticker get live prices; the rest are dated snapshots of the file's value.
              </p>
            </div>
          )}
        </div>

        <footer className="flex justify-end gap-2 border-t border-line p-4">
          <button type="button" onClick={onClose} className="border border-line-hi px-4 py-1.5 text-xs tracking-widest text-ink-dim hover:text-ink">CANCEL</button>
          <button type="button" onClick={confirm} disabled={!importable.length} className="border border-arc bg-arc/10 px-4 py-1.5 text-xs tracking-widest text-arc hover:bg-arc/20 disabled:opacity-40">
            IMPORT {importable.length || ''} PORTFOLIO{importable.length === 1 ? '' : 'S'}
          </button>
        </footer>
      </div>
    </div>
  )
}
