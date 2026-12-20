import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { platform } from '../../platform/index.js'
import { filenameHint } from '../../core/import/detect.js'
import { formatDate } from '../../core/lib/format.js'
import { usePortfolioContext } from '../context/PortfolioContext.jsx'
import CsvImportAll from './CsvImportAll.jsx'
import CsvImportPreview from './CsvImportPreview.jsx'
import { GhostButton, inputBase } from './ui/Controls.jsx'

// Lists the broker exports found in the project's data/ folder, lets you pick the account for each, and opens the preview.
export default function CsvImportSettings() {
  if (!platform.localApi) return null // only where a dev server / native folder access exists
  return <FolderImport />
}

function FolderImport() {
  const { portfolios } = usePortfolioContext()
  const [list, setList] = useState({ status: 'loading', files: [], error: null })
  const [chosen, setChosen] = useState({}) // filename -> account id (overrides the suggestion)
  const [preview, setPreview] = useState(null)
  const [importAll, setImportAll] = useState(false)
  const [notice, setNotice] = useState(null)

  const load = useCallback(() => {
    setList((l) => ({ ...l, status: 'loading' }))
    fetch(platform.localApi())
      .then((r) => r.json())
      .then((b) => setList(b.ok ? { status: 'ready', files: b.files, error: null } : { status: 'error', files: [], error: b.error }))
      .catch(() => setList({ status: 'error', files: [], error: 'Could not reach the local import service. Is npm run dev running?' }))
  }, [])
  useEffect(load, [load])

  // The account for each file: the user's pick, else a guess from the file name (or the only account there is).
  const rows = useMemo(
    () => list.files.map((f) => ({ ...f, portfolioId: chosen[f.filename] ?? filenameHint(f.filename, portfolios) ?? (portfolios.length === 1 ? portfolios[0].id : '') })),
    [list.files, chosen, portfolios],
  )
  const ready = rows.filter((r) => r.portfolioId)
  const dupes = new Set(ready.map((r) => r.portfolioId).filter((id, i, a) => a.indexOf(id) !== i))
  const importable = ready.filter((r) => !dupes.has(r.portfolioId))

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] leading-relaxed text-ink-dim">
          Put broker exports (.csv, .tsv, .txt) in the <span className="text-ink">data</span> folder ({platform.isDesktop ? 'open it with the button above' : "the project's data/ folder"}). They are read and cleaned on this computer: only name/ticker, quantity, cost, value, currency and type are kept - account numbers, holder names, national IDs and every other column are discarded first.
        </p>
        <button type="button" onClick={load} className="shrink-0 p-1 text-ink-dim hover:text-arc" aria-label="Look for files again" title="Look for files again">
          <RefreshCw size={13} />
        </button>
      </div>

      {list.status === 'error' && <p role="alert" className="text-xs text-loss">{list.error}</p>}
      {list.status === 'ready' && rows.length === 0 && <p className="text-xs text-ink-dim">No importable files found in data/.</p>}

      <ul className="divide-y divide-arc/10 text-xs">
        {rows.map((f) => (
          <li key={f.filename} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <span className="block truncate text-ink">{f.filename}</span>
              <span className="text-[11px] text-ink-dim">
                {(f.size / 1024).toFixed(1)} KB · {formatDate(f.modifiedAt)}
              </span>
            </span>
            <span className="flex items-center gap-2">
              <select className={`${inputBase} w-40`} value={f.portfolioId} onChange={(e) => setChosen((c) => ({ ...c, [f.filename]: e.target.value }))} aria-label={`Account for ${f.filename}`}>
                <option value="">Choose account…</option>
                {portfolios.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <GhostButton onClick={() => setPreview({ filename: f.filename, portfolioId: f.portfolioId })} disabled={!f.portfolioId}>
                PREVIEW
              </GhostButton>
            </span>
          </li>
        ))}
      </ul>

      {dupes.size > 0 && <p className="text-[11px] text-warn">Two files point at the same account - pick different accounts to import them together.</p>}
      {importable.length >= 2 && (
        <GhostButton onClick={() => setImportAll(true)}>IMPORT ALL CHOSEN FILES ({importable.length})</GhostButton>
      )}
      {notice && <p role="status" className="text-xs text-gain">{notice}</p>}

      {importAll && <CsvImportAll files={importable} onClose={() => setImportAll(false)} onDone={setNotice} />}
      {preview && <CsvImportPreview file={preview} onClose={() => setPreview(null)} onDone={setNotice} />}
    </div>
  )
}
