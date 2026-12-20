import { useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'
import { ACCENTS, regionDefaults, SETUP_PRESETS } from '../../../core/config/profile.js'
import { EXCHANGES } from '../../../core/lib/markets.js'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import { useUi } from '../../context/UiContext.jsx'
import { Chip, GhostButton } from '../ui/Controls.jsx'
import AccountsEditor from './AccountsEditor.jsx'
import RegionFields from './RegionFields.jsx'

const STEPS = ['Region', 'Accounts', 'Markets']
let seq = 0
const draft = (a, i) => ({ key: ++seq, name: a.name, kind: a.kind, accent: ACCENTS[i % ACCENTS.length] })

// First run: J.A.R.V.I.S. knows nothing about you. Three quick questions (currency and formats, your accounts, the
// markets to watch), all changeable later in Settings. Nothing here is sent anywhere; it is stored on this computer.
export default function SetupWizard() {
  const { actions } = usePortfolioContext()
  const { update } = useSettings()
  const { openImport } = useUi()

  const [step, setStep] = useState(0)
  const [region, setRegion] = useState({ baseCurrency: 'USD', locale: 'en-US' })
  const [accounts, setAccounts] = useState(() => SETUP_PRESETS[1].accounts.map(draft))
  const [exchanges, setExchanges] = useState(() => new Set(regionDefaults('USD').exchanges))
  const [touchedMarkets, setTouchedMarkets] = useState(false)

  const local = useMemo(() => regionDefaults(region.baseCurrency), [region.baseCurrency])
  const namesOk = accounts.every((a) => a.name.trim()) && accounts.length > 0
  const canNext = step === 1 ? namesOk : true

  const setRegionAndMarkets = (r) => {
    setRegion(r)
    if (!touchedMarkets) setExchanges(new Set(regionDefaults(r.baseCurrency).exchanges)) // follow the currency until the user picks
  }
  const toggleExchange = (id) => {
    setTouchedMarkets(true)
    setExchanges((s) => {
      const n = new Set(s)
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  }

  const finish = (thenImport) => {
    actions.completeSetup({ ...region, accounts: accounts.map(({ name, kind, accent }) => ({ name: name.trim(), kind, accent })) })
    update({ exchanges: EXCHANGES.map((e) => e.id).filter((id) => exchanges.has(id)), watchlist: local.watchlist })
    if (thenImport) openImport()
  }

  return (
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-void/95 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Set up J.A.R.V.I.S.">
      <div className="panel mx-auto my-6 w-full max-w-2xl">
        <header className="border-b border-arc/20 px-5 py-4">
          <h1 className="glow-text text-lg tracking-[0.35em] text-arc">J.A.R.V.I.S.</h1>
          <p className="mt-1 text-xs text-ink-dim">Welcome. Three quick questions to make this dashboard yours. Everything stays on this computer and can be changed later in Settings.</p>
          <ol className="mt-4 flex gap-2" aria-label="Setup steps">
            {STEPS.map((label, i) => (
              <li key={label} aria-current={i === step ? 'step' : undefined} className={`flex flex-1 items-center gap-2 border-b-2 pb-1.5 text-[10px] uppercase tracking-[0.2em] ${i === step ? 'border-arc text-arc' : i < step ? 'border-arc/40 text-ink' : 'border-line text-ink-dim'}`}>
                {i < step ? <Check size={11} aria-hidden /> : <span>{i + 1}</span>}
                {label}
              </li>
            ))}
          </ol>
        </header>

        <div className="min-h-[19rem] space-y-4 px-5 py-5">
          {step === 0 && (
            <>
              <h2 className="text-sm text-ink">Which currency do you think in?</h2>
              <RegionFields idPrefix="setup" baseCurrency={region.baseCurrency} locale={region.locale} onChange={setRegionAndMarkets} />
            </>
          )}

          {step === 1 && (
            <>
              <div>
                <h2 className="text-sm text-ink">Where do you keep your money?</h2>
                <p className="mt-1 text-xs text-ink-dim">One entry per bank, broker or wallet - name them anything. Start from a template or build your own.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SETUP_PRESETS.map((p) => (
                  <Chip key={p.id} onClick={() => setAccounts(p.accounts.map(draft))}>
                    {p.label}
                  </Chip>
                ))}
              </div>
              <AccountsEditor
                accounts={accounts}
                onChange={(key, patch) => setAccounts((l) => l.map((a) => (a.key === key ? { ...a, ...patch } : a)))}
                onAdd={() => setAccounts((l) => [...l, draft({ name: '', kind: 'brokerage' }, l.length)])}
                onRemove={(key) => setAccounts((l) => l.filter((a) => a.key !== key))}
              />
              {!namesOk && <p role="alert" className="text-[11px] text-warn">Give every account a name.</p>}
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <h2 className="text-sm text-ink">Which stock markets should the dashboard show?</h2>
                <p className="mt-1 text-xs text-ink-dim">Opening hours and countdowns appear in the Market status panel. Suggested for {region.baseCurrency}; pick any.</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {EXCHANGES.map((e) => (
                  <Chip key={e.id} active={exchanges.has(e.id)} onClick={() => toggleExchange(e.id)}>
                    {e.name}
                  </Chip>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-ink-dim">
                Starter watchlist for Top movers: <span className="text-ink">{local.watchlist.slice(0, 8).join(', ')}</span>
                {local.watchlist.length > 8 && ` and ${local.watchlist.length - 8} more`}. Edit it any time in Settings.
              </p>
              <p className="text-[11px] leading-relaxed text-ink-dim">
                Next you can import your holdings from a broker CSV, or type them in per account.
              </p>
            </>
          )}
        </div>

        <footer className="flex items-center justify-between gap-2 border-t border-arc/15 px-5 py-3">
          <GhostButton icon={ArrowLeft} onClick={() => setStep((s) => s - 1)} disabled={step === 0}>
            BACK
          </GhostButton>
          {step < STEPS.length - 1 ? (
            <GhostButton icon={ArrowRight} onClick={() => setStep((s) => s + 1)} disabled={!canNext}>
              NEXT
            </GhostButton>
          ) : (
            <div className="flex flex-wrap justify-end gap-2">
              <GhostButton onClick={() => finish(false)}>START EMPTY</GhostButton>
              <button type="button" onClick={() => finish(true)} className="btn-hud flex items-center gap-1.5 bg-arc/15 px-3 py-1.5 text-[11px] tracking-widest">
                <Check size={13} aria-hidden /> START &amp; IMPORT DATA
              </button>
            </div>
          )}
        </footer>
      </div>
    </div>
  )
}
