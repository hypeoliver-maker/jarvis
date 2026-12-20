import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ClipboardPaste, FileText, ShieldCheck, Trash2, UploadCloud, X } from 'lucide-react'
import { platform } from '../../../platform/index.js'
import { activity } from '../../../core/lib/activity.js'
import { decodeCsv } from '../../../core/import/decode.js'
import { BROKER_LABEL, detectSource } from '../../../core/import/detect.js'
import { runImport } from '../../../core/import/pipeline.js'
import { computeImport, estimateValueBase } from '../../../core/lib/importApply.js'
import { formatMoney, formatNumber } from '../../../core/lib/format.js'
import { MAX_BYTES, scrubText } from '../../../core/lib/portfolioCsv.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'

const ACCEPT = '.csv,.tsv,.txt,text/csv,text/plain'
const MAX_FILES = 12
const num = (n, d = 2) => (n == null ? '-' : formatNumber(n, { maximumFractionDigits: d }))
const kb = (n) => `${(n / 1024).toFixed(1)} KB`

/**
 * Import wizard: drop or pick CSV/TXT exports, or paste data. Each file is decoded, matched to a broker,
 * cleaned (allow-list of columns, personal data blocked) and shown for review; nothing is saved until you confirm.
 * Raw bytes live only in this component's memory and are discarded when it closes - they are never stored or sent anywhere.
 */
export default function ImportWizard({ onClose }) {
  const { portfolios, profile, actions, feed } = usePortfolioContext()
  const baseCurrency = profile.baseCurrency
  const accountName = (id) => portfolios.find((p) => p.id === id)?.name ?? id
  const [items, setItems] = useState([])
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasted, setPasted] = useState('')
  const [dragging, setDragging] = useState(false)
  const [done, setDone] = useState(null)
  const bytesRef = useRef(new Map()) // id -> Uint8Array (memory only)
  const tokens = useRef(new Map()) // id -> latest run token, so a slow older run can't overwrite a newer one
  const seq = useRef(0)
  const closeRef = useRef(onClose) // latest onClose without re-running the cleanup effect below
  closeRef.current = onClose

  const patch = useCallback((id, p) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...p } : i))), [])

  const run = useCallback(
    async (id, target, mode) => {
      const bytes = bytesRef.current.get(id)
      if (!bytes || !target) return
      const token = (tokens.current.get(id) ?? 0) + 1
      tokens.current.set(id, token)
      patch(id, { status: 'processing', error: null })
      const done = activity.begin('IMPORT')
      try {
        const result = await runImport({ bytes, portfolio: portfolios.find((p) => p.id === target), baseCurrency, mode, fetchImpl: (...a) => platform.http.fetch(...a) })
        if (tokens.current.get(id) !== token) return
        patch(id, result.ok ? { status: 'ready', result, error: null } : { status: 'error', result: null, error: result.error })
      } catch (e) {
        if (tokens.current.get(id) === token) patch(id, { status: 'error', result: null, error: e.message })
      } finally {
        done()
      }
    },
    [patch, portfolios, baseCurrency],
  )

  const addBytes = useCallback(
    (name, bytes) => {
      const id = ++seq.current
      bytesRef.current.set(id, bytes)
      const detect = detectSource(decodeCsv(bytes), name, { portfolios, baseCurrency }) // header names only; the decoded text is dropped right away
      setItems((l) => [...l, { id, name, size: bytes.byteLength, detect, target: detect.suggested ?? '', mode: 'auto', status: detect.suggested ? 'processing' : 'needs-target', result: null, error: null }])
      if (detect.suggested) run(id, detect.suggested, 'auto')
    },
    [run],
  )

  const addFiles = useCallback(
    async (files) => {
      for (const file of files.slice(0, MAX_FILES)) {
        const fail = (error) => setItems((l) => [...l, { id: ++seq.current, name: file.name, size: file.size, detect: null, target: '', mode: 'auto', status: 'error', result: null, error }])
        if (!/\.(csv|tsv|txt)$/i.test(file.name)) fail('Unsupported file type - use a .csv, .tsv or .txt export.')
        else if (file.size > MAX_BYTES) fail('The file is larger than 2 MB - is it really a portfolio export?')
        else addBytes(file.name, new Uint8Array(await platform.files.readFile(file)))
      }
    },
    [addBytes],
  )

  const browse = async () => addFiles(await platform.files.pickFiles({ accept: ACCEPT, multiple: true }))

  const addPasted = () => {
    if (!pasted.trim()) return
    addBytes('Pasted data', new TextEncoder().encode(pasted))
    setPasted('')
    setPasteOpen(false)
  }

  const setTarget = (item, target) => {
    patch(item.id, { target, result: null })
    if (target) run(item.id, target, item.mode)
    else patch(item.id, { status: 'needs-target' })
  }
  const setMode = (item, snapshot) => {
    const mode = snapshot ? 'snapshot' : 'auto'
    patch(item.id, { mode })
    if (item.target) run(item.id, item.target, mode)
  }
  const remove = (id) => {
    bytesRef.current.delete(id)
    tokens.current.delete(id)
    setItems((l) => l.filter((i) => i.id !== id))
  }

  // Never keep raw file contents around, and stop the browser from navigating away if a file is dropped outside the drop zone.
  useEffect(() => {
    const bytes = bytesRef.current
    const stop = (e) => e.preventDefault()
    const onKey = (e) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('dragover', stop)
    window.addEventListener('drop', stop)
    window.addEventListener('keydown', onKey)
    return () => {
      bytes.clear()
      window.removeEventListener('dragover', stop)
      window.removeEventListener('drop', stop)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // ---- derived state ----
  const readyTargets = items.filter((i) => i.status === 'ready').map((i) => i.target)
  const duplicated = new Set(readyTargets.filter((t, i) => readyTargets.indexOf(t) !== i))
  const importable = items.filter((i) => i.status === 'ready' && !duplicated.has(i.target))
  const pending = items.some((i) => i.status === 'processing')
  const step = done ? 3 : !items.length ? 1 : importable.length && !duplicated.size ? 3 : 2

  const plans = useMemo(
    () => Object.fromEntries(importable.map((i) => [i.id, computeImport(i.result, portfolios.find((p) => p.id === i.target), feed.fx.toBase, baseCurrency)])),
    [importable, portfolios, feed.fx, baseCurrency],
  )

  const confirm = () => {
    for (const i of importable) actions.savePortfolio(i.target, { balances: plans[i.id].balances, holdings: plans[i.id].holdings })
    bytesRef.current.clear()
    setDone({ names: importable.map((i) => accountName(i.target)), positions: importable.reduce((s, i) => s + i.result.holdings.length, 0) })
  }

  const steps = ['Add data', 'Review', 'Import']

  return (
    <div className="fixed inset-0 z-[85] flex items-start justify-center overflow-y-auto bg-black/80 p-4 sm:items-center" role="dialog" aria-modal="true" aria-label="Import portfolios">
      <div className="w-full max-w-3xl border border-line-hi bg-panel" style={{ borderTop: '2px solid var(--color-arc)' }}>
        <header className="flex items-center justify-between gap-3 border-b border-line p-4">
          <div>
            <h2 className="glow-text text-sm uppercase tracking-[0.25em] text-arc">Import portfolios</h2>
            <ol className="mt-1 flex items-center gap-2 text-[11px] tracking-widest">
              {steps.map((s, i) => (
                <li key={s} className={`flex items-center gap-2 ${step === i + 1 ? 'text-arc' : step > i + 1 ? 'text-gain' : 'text-ink-dim'}`}>
                  <span className={`grid h-4 w-4 place-items-center border text-[10px] ${step === i + 1 ? 'border-arc' : 'border-line-hi'}`}>{step > i + 1 ? '✓' : i + 1}</span>
                  {s}
                  {i < steps.length - 1 && <span className="text-line-hi">—</span>}
                </li>
              ))}
            </ol>
          </div>
          <button type="button" onClick={onClose} className="btn-hud p-1.5" aria-label="Close import wizard"><X size={16} /></button>
        </header>

        {done ? (
          <div className="space-y-3 p-8 text-center">
            <CheckCircle2 size={36} className="mx-auto text-gain" aria-hidden />
            <p className="text-sm text-ink">Imported {done.positions} position{done.positions === 1 ? '' : 's'} into {done.names.join(', ')}.</p>
            <p className="text-xs text-ink-dim">The raw file contents were discarded. You can find everything under Portfolios.</p>
            <button type="button" onClick={onClose} className="btn-hud px-6 py-2 text-xs tracking-widest">DONE</button>
          </div>
        ) : (
          <div className="space-y-4 p-4">
            {/* ---- Step 1: drop zone ---- */}
            <div
              onDragOver={(e) => (e.preventDefault(), setDragging(true))}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                addFiles([...e.dataTransfer.files])
              }}
              className={`flex flex-col items-center gap-2 border border-dashed p-5 text-center transition-colors ${dragging ? 'border-arc bg-arc/10' : 'border-line-hi bg-void/40'}`}
            >
              <UploadCloud size={items.length ? 20 : 28} className="text-arc" aria-hidden />
              <p className="text-xs text-ink">Drop your CSV / TXT exports here</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={browse} className="btn-hud px-3 py-1.5 text-xs tracking-widest">BROWSE FILES</button>
                <button type="button" onClick={() => setPasteOpen((v) => !v)} className="btn-hud flex items-center gap-1.5 px-3 py-1.5 text-xs tracking-widest">
                  <ClipboardPaste size={13} aria-hidden /> PASTE DATA
                </button>
              </div>
              <p className="flex items-center gap-1.5 text-[11px] text-ink-dim">
                <ShieldCheck size={12} className="text-gain" aria-hidden /> Read on this computer only. Kept: name/ticker, quantity, cost, value, currency, type. Account numbers, names and IDs are discarded.
              </p>
            </div>

            {pasteOpen && (
              <div className="space-y-2">
                <textarea
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  rows={6}
                  spellCheck={false}
                  aria-label="Pasted portfolio data"
                  placeholder={'Paste the table from your broker (copied from a spreadsheet or CSV), or a line like:\nJeg har 8250,40 kr i bitcoin'}
                  className="scroll-thin w-full resize-y border border-line-hi bg-void px-2 py-1.5 text-xs text-ink placeholder:text-ink-dim/50 focus:border-arc focus:outline-none"
                />
                <button type="button" onClick={addPasted} disabled={!pasted.trim()} className="btn-hud px-3 py-1.5 text-xs tracking-widest disabled:opacity-40">ADD PASTED DATA</button>
              </div>
            )}

            {/* ---- Step 2: review each file ---- */}
            {items.length > 0 && (
              <ul className="space-y-3">
                {items.map((item) => {
                  const res = item.result
                  const looksWrong = item.target && item.detect?.candidates.length > 0 && !item.detect.candidates.includes(item.target)
                  const live = res?.rows.filter((r) => r.treatment === 'live').length ?? 0
                  const warnings = res ? [...res.report.warnings, ...res.report.skipped.map((s) => `line ${s.line}: ${s.reason}`)] : []
                  return (
                    <li key={item.id} className="glass-inner space-y-2 p-3 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText size={14} className="shrink-0 text-arc" aria-hidden />
                          <span className="truncate text-ink" title="Names that look like account numbers are hidden">{scrubText(item.name).text}</span>
                          <span className="shrink-0 text-ink-dim">{kb(item.size)}</span>
                          {item.detect && <span className="shrink-0 border border-arc/30 px-1.5 text-[10px] tracking-widest text-arc">{BROKER_LABEL[item.detect.broker].toUpperCase()}</span>}
                        </div>
                        <button type="button" onClick={() => remove(item.id)} className="shrink-0 text-ink-dim hover:text-loss" aria-label={`Remove ${scrubText(item.name).text}`}><Trash2 size={14} /></button>
                      </div>

                      {item.status !== 'error' || item.detect ? (
                        <div className="flex flex-wrap items-center gap-3">
                          <label className="flex items-center gap-2">
                            <span className="text-[11px] tracking-widest text-ink-dim">IMPORT INTO</span>
                            <select
                              value={item.target}
                              onChange={(e) => setTarget(item, e.target.value)}
                              aria-label={`Destination portfolio for ${scrubText(item.name).text}`}
                              className="border border-line-hi bg-void px-2 py-1 text-xs text-ink focus:border-arc focus:outline-none"
                            >
                              <option value="">Choose portfolio…</option>
                              {portfolios.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                            </select>
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-ink-dim" title="Every position becomes a dated snapshot of the file's value">
                            <input type="checkbox" checked={item.mode === 'snapshot'} onChange={(e) => setMode(item, e.target.checked)} className="accent-[var(--color-arc)]" />
                            Use file values, not live prices
                          </label>
                        </div>
                      ) : null}

                      {item.status === 'needs-target' && <p className="text-warn">Choose which portfolio this file belongs to.</p>}
                      {item.status === 'processing' && <p className="text-ink-dim">Reading, cleaning and checking tickers…</p>}
                      {item.status === 'error' && <p role="alert" className="flex items-center gap-1.5 text-loss"><AlertTriangle size={13} aria-hidden /> {item.error}</p>}
                      {looksWrong && <p className="text-warn">⚠ This looks like a {BROKER_LABEL[item.detect.broker]}, but the destination is {accountName(item.target)}.</p>}
                      {item.status === 'ready' && duplicated.has(item.target) && <p className="text-warn">⚠ Another file also targets {accountName(item.target)} - pick different destinations.</p>}

                      {item.status === 'ready' && (
                        <>
                          <p className="text-ink">
                            {res.kind === 'note' ? 'Balance from a text note' : <>{res.rows.length} position{res.rows.length === 1 ? '' : 's'} <span className="text-ink-dim">({live} live, {res.rows.length - live} snapshot)</span></>}
                            {res.cashByCurrency && Object.keys(res.cashByCurrency).length > 0 && <span className="text-ink-dim"> + cash</span>}
                            <span className="text-ink-dim"> · ≈ </span>{formatMoney(estimateValueBase(res, feed.fx.toBase, baseCurrency))}
                            {res.report.blockedColumns.length > 0 && <span className="text-gain"> · {res.report.blockedColumns.length} personal column{res.report.blockedColumns.length === 1 ? '' : 's'} blocked</span>}
                          </p>
                          {warnings.length > 0 && (
                            <ul className="space-y-0.5 text-[11px] text-warn">
                              {warnings.slice(0, 4).map((w) => <li key={w}>⚠ {w}</li>)}
                              {warnings.length > 4 && <li className="text-ink-dim">+ {warnings.length - 4} more</li>}
                            </ul>
                          )}
                          {res.balancesBase && <p className="text-ink-dim">Balances: {Object.entries(res.balancesBase).map(([c, v]) => `${c} ${formatMoney(v)}`).join(' · ')}</p>}
                          {res.rows.length > 0 && (
                            <details>
                              <summary className="cursor-pointer select-none text-[11px] tracking-widest text-ink-dim hover:text-arc">SHOW POSITIONS</summary>
                              <div className="mt-2 overflow-x-auto">
                                <table className="w-full min-w-[520px] text-left text-[11px]">
                                  <thead className="text-[10px] uppercase tracking-widest text-ink-dim">
                                    <tr><th className="pr-2 font-normal">Name</th><th className="pr-2 font-normal">Ticker</th><th className="pr-2 text-right font-normal">Qty</th><th className="pr-2 text-right font-normal">Cost/unit</th><th className="pr-2 text-right font-normal">File value</th><th className="font-normal">Priced by</th></tr>
                                  </thead>
                                  <tbody className="divide-y divide-arc/10">
                                    {res.rows.map((r, i) => (
                                      <tr key={i}>
                                        <td className="py-0.5 pr-2 text-ink">{r.name}</td><td className="pr-2">{r.ticker ?? '-'}</td>
                                        <td className="pr-2 text-right tabular-nums">{num(r.quantity, 6)}</td>
                                        <td className="pr-2 text-right tabular-nums">{r.avgCost != null ? `${num(r.avgCost)} ${r.currency}` : '-'}</td>
                                        <td className="pr-2 text-right tabular-nums">{r.value != null ? `${num(r.value, 0)} ${r.valueCurrency}` : '-'}</td>
                                        <td className={r.treatment === 'live' ? 'text-arc' : 'text-ink-dim'}>{r.treatment === 'live' ? 'live price' : 'file value'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </details>
                          )}
                          {plans[item.id] && (plans[item.id].replacedPositions > 0 || plans[item.id].replacedBalance > 0) && (
                            <p className="text-[11px] text-ink-dim">Replaces {plans[item.id].replacedPositions} existing position{plans[item.id].replacedPositions === 1 ? '' : 's'}{plans[item.id].replacedBalance > 0 ? ` and ${formatMoney(plans[item.id].replacedBalance)} of typed balances` : ''}.</p>
                          )}
                        </>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )}

        {!done && (
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-4">
            <p className="text-[11px] text-ink-dim">{items.length ? `${importable.length} of ${items.length} ready` : 'Importing replaces the positions of each chosen portfolio.'}</p>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="border border-line-hi px-4 py-1.5 text-xs tracking-widest text-ink-dim hover:text-ink">CANCEL</button>
              <button type="button" onClick={confirm} disabled={!importable.length || duplicated.size > 0 || pending} className="border border-arc bg-arc/10 px-4 py-1.5 text-xs tracking-widest text-arc hover:bg-arc/20 disabled:opacity-40">
                IMPORT {importable.length || ''} PORTFOLIO{importable.length === 1 ? '' : 'S'}
              </button>
            </div>
          </footer>
        )}
      </div>
    </div>
  )
}
