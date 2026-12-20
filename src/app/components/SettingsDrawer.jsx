import { useEffect } from 'react'
import { BellRing, Coins, Database, Globe2, SlidersHorizontal, X } from 'lucide-react'
import { useUi } from '../context/UiContext.jsx'
import AccountsTab from './settings/AccountsTab.jsx'
import AlertsTab from './settings/AlertsTab.jsx'
import DataTab from './settings/DataTab.jsx'
import GeneralTab from './settings/GeneralTab.jsx'
import MarketsTab from './settings/MarketsTab.jsx'

const TABS = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, View: GeneralTab },
  { id: 'accounts', label: 'Accounts', icon: Coins, View: AccountsTab },
  { id: 'markets', label: 'Markets', icon: Globe2, View: MarketsTab },
  { id: 'alerts', label: 'Alerts', icon: BellRing, View: AlertsTab },
  { id: 'data', label: 'Data', icon: Database, View: DataTab },
]

// Settings, organised into tabs instead of one long scroll:
//   General  - display, refresh, chart        Accounts - currency & format, accounts, target allocation
//   Markets  - exchanges, commodities, watchlist, data sources, news
//   Alerts   - macro & crash alerts, mail notifications        Data - import, backup, reset
export default function SettingsDrawer() {
  const { settingsOpen, setSettingsOpen, settingsTab, setSettingsTab } = useUi()

  useEffect(() => {
    if (!settingsOpen) return
    const onKey = (e) => e.key === 'Escape' && setSettingsOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settingsOpen, setSettingsOpen])

  if (!settingsOpen) return null

  const active = TABS.find((t) => t.id === settingsTab) ?? TABS[0]

  return (
    <div className="fixed inset-0 z-[70] flex justify-end bg-black/60 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && setSettingsOpen(false)}>
      <aside role="dialog" aria-modal="true" aria-label="Settings" className="panel flex h-full w-full max-w-lg flex-col rounded-none">
        <header className="flex items-center justify-between border-b border-arc/20 px-4 py-3">
          <h2 className="glow-text text-sm uppercase tracking-[0.3em] text-arc">Settings</h2>
          <button type="button" onClick={() => setSettingsOpen(false)} className="btn-hud p-1.5" aria-label="Close settings" autoFocus>
            <X size={16} />
          </button>
        </header>

        <div role="tablist" aria-label="Settings sections" className="flex border-b border-arc/15">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={active.id === id}
              aria-controls="settings-panel"
              onClick={() => setSettingsTab(id)}
              className={`flex flex-1 items-center justify-center gap-1.5 px-1.5 py-2.5 text-[10px] uppercase tracking-[0.12em] sm:text-[11px] sm:tracking-[0.16em] transition-colors ${
                active.id === id ? 'bg-arc/10 text-arc shadow-[inset_0_-2px_0_var(--color-arc)]' : 'text-ink-dim hover:text-arc'
              }`}
            >
              <Icon size={13} aria-hidden />
              {label}
            </button>
          ))}
        </div>

        <div id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${active.id}`} className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <active.View />
        </div>
      </aside>
    </div>
  )
}
