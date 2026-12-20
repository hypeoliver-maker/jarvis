import { useRef, useState } from 'react'
import { Database, Download, FileSpreadsheet, FolderOpen, RotateCcw, Trash2, Upload, UploadCloud } from 'lucide-react'
import { platform } from '../../../platform/index.js'
import { sanitizeHistory } from '../../../core/lib/history.js'
import { useConfirm } from '../../context/ConfirmContext.jsx'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useUi } from '../../context/UiContext.jsx'
import CsvImportSettings from '../CsvImportSettings.jsx'
import { DangerButton, GhostButton } from '../ui/Controls.jsx'
import Section from './Section.jsx'

export default function DataTab() {
  const { setSettingsOpen, openImport } = useUi()
  const { reset: resetSettings } = useSettings()
  const { portfolios, profile, actions, history } = usePortfolioContext()
  const ask = useConfirm()
  const [notice, setNotice] = useState(null)
  const fileRef = useRef(null)

  const exportJson = () => {
    const body = { app: 'jarvis', version: 3, exportedAt: new Date().toISOString(), baseCurrency: profile.baseCurrency, locale: profile.locale, portfolios, history: history.points }
    platform.files.saveFile(`jarvis-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(body, null, 2))
  }

  const importJson = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const text = await file.text()
    const r = actions.importJson(text)
    if (!r.ok) return setNotice({ ok: false, text: `Import failed: ${r.error}` })
    try {
      const h = JSON.parse(text).history
      if (h) history.replace(sanitizeHistory(h))
    } catch {
      /* already validated by importJson */
    }
    setNotice({ ok: true, text: 'Backup imported.' })
  }

  const confirmThen = async (msg, fn, done, confirmLabel) => {
    if (await ask(msg, { confirmLabel })) {
      fn()
      setNotice({ ok: true, text: done })
    }
  }

  return (
    <>
      <Section icon={UploadCloud} title="Import holdings">
        <p className="text-[11px] leading-relaxed text-ink-dim">Drop or paste CSV/TXT exports from your broker. Files are read on this computer only; account numbers, names and IDs are discarded.</p>
        <GhostButton
          icon={UploadCloud}
          onClick={() => {
            setSettingsOpen(false)
            openImport()
          }}
        >
          OPEN IMPORT WIZARD
        </GhostButton>
      </Section>

      {platform.localApi && (
        <Section icon={FileSpreadsheet} title="Import from the data folder (advanced)">
          {platform.openDataFolder && (
            <div className="flex flex-wrap items-center gap-2">
              <GhostButton icon={FolderOpen} onClick={platform.openDataFolder}>
                OPEN DATA FOLDER
              </GhostButton>
              {platform.app?.dataFolder && <span className="min-w-0 truncate text-[11px] text-ink-dim" title={platform.app.dataFolder}>{platform.app.dataFolder}</span>}
            </div>
          )}
          <CsvImportSettings />
        </Section>
      )}

      <Section icon={Database} title="Backup">
        <div className="flex flex-wrap gap-2">
          <GhostButton icon={Download} onClick={exportJson}>
            EXPORT
          </GhostButton>
          <GhostButton icon={Upload} onClick={() => fileRef.current?.click()}>
            IMPORT
          </GhostButton>
          <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={importJson} />
        </div>
        <p className="text-[11px] leading-snug text-ink-dim">A backup holds your currency, accounts, balances, positions and value history (notes and settings are not included). Everything else lives only on {platform.storageLabel}.</p>
      </Section>

      <Section icon={RotateCcw} title="Reset">
        <div className="flex flex-wrap gap-2">
          <DangerButton icon={Trash2} onClick={() => confirmThen('Zero every balance and delete every position? Your accounts and settings stay. Export first if unsure.', actions.clearAll, 'Balances and positions cleared.')}>
            CLEAR ALL BALANCES
          </DangerButton>
          <DangerButton icon={Trash2} onClick={() => confirmThen('Delete the recorded value history? The graph starts over.', history.clear, 'History cleared.')}>
            CLEAR HISTORY
          </DangerButton>
          <GhostButton icon={RotateCcw} onClick={() => confirmThen('Restore all settings to their defaults?', resetSettings, 'Settings restored.')}>
            DEFAULT SETTINGS
          </GhostButton>
        </div>
        <div className="border-t border-arc/10 pt-3">
          <DangerButton
            icon={RotateCcw}
            onClick={async () => {
              if (!(await ask('Start over? This deletes your accounts, balances and positions and takes you back to the setup wizard. Export a backup first if unsure.', { confirmLabel: 'START OVER' }))) return
              setSettingsOpen(false)
              actions.reset()
              history.clear()
            }}
          >
            START OVER (SETUP WIZARD)
          </DangerButton>
        </div>
        {notice && (
          <p role="status" className={`text-xs ${notice.ok ? 'text-gain' : 'text-loss'}`}>
            {notice.text}
          </p>
        )}
      </Section>
    </>
  )
}
