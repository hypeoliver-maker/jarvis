import { useState } from 'react'
import { Briefcase, StickyNote, Terminal } from 'lucide-react'
import Panel from '../components/ui/Panel.jsx'
import NotesTab from './zone6/NotesTab.jsx'
import PortfoliosTab from './zone6/PortfoliosTab.jsx'
import TerminalTab from './zone6/TerminalTab.jsx'

const TABS = [
  { id: 'portfolios', label: 'Portfolios', icon: Briefcase, View: PortfoliosTab },
  { id: 'terminal', label: 'Terminal', icon: Terminal, View: TerminalTab },
  { id: 'notes', label: 'Notes', icon: StickyNote, View: NotesTab },
]

export default function Zone6Side({ className = '' }) {
  const [tab, setTab] = useState('portfolios')

  return (
    // Portfolios hug their rows (no dead space below a short list); Terminal and Notes need room, so they take the column.
    <Panel bare zone={6} className={`${tab === 'portfolios' ? 'flex-none lg:max-h-[68%]' : 'min-h-[22rem] flex-1 lg:min-h-0'} ${className}`}>
      <div role="tablist" aria-label="Side panel" className="flex border-b border-arc/15">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`flex flex-1 items-center justify-center gap-1.5 px-2 py-2.5 text-[11px] uppercase tracking-[0.18em] transition-colors ${
              tab === id ? 'bg-arc/10 text-arc shadow-[inset_0_-2px_0_var(--color-arc)]' : 'text-ink-dim hover:text-arc'
            }`}
          >
            <Icon size={13} aria-hidden />
            {label}
          </button>
        ))}
      </div>
      {/* All tabs stay mounted (hidden when inactive) so the terminal transcript and notes survive tab switches. */}
      {TABS.map(({ id, View }) => (
        <div key={id} role="tabpanel" hidden={tab !== id} className={tab === id ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <View />
        </div>
      ))}
    </Panel>
  )
}
