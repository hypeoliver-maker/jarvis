import { useState } from 'react'
import { Globe, Landmark, Target } from 'lucide-react'
import { ASSET_CLASSES, CLASS_META } from '../../../core/config/portfolios.js'
import { parseTargets } from '../../../core/lib/rebalance.js'
import { useConfirm } from '../../context/ConfirmContext.jsx'
import { usePortfolioContext } from '../../context/PortfolioContext.jsx'
import { useSettings } from '../../context/SettingsContext.jsx'
import AccountsEditor from '../setup/AccountsEditor.jsx'
import RegionFields from '../setup/RegionFields.jsx'
import { Field, GhostButton, inputCls } from '../ui/Controls.jsx'
import Section from './Section.jsx'

function RegionSection() {
  const { profile, actions, history } = usePortfolioContext()
  const ask = useConfirm()
  const [draft, setDraft] = useState({ baseCurrency: profile.baseCurrency, locale: profile.locale })
  const changed = draft.baseCurrency !== profile.baseCurrency || draft.locale !== profile.locale
  const currencyChanged = draft.baseCurrency !== profile.baseCurrency

  const apply = async () => {
    if (currencyChanged) {
      const ok = await ask(
        `Change the base currency from ${profile.baseCurrency} to ${draft.baseCurrency}?\n\nAmounts you typed as balances are NOT converted - they will simply be read as ${draft.baseCurrency}. Positions are re-valued at live rates. The recorded net-worth history is in ${profile.baseCurrency} and will be cleared.`,
        { confirmLabel: 'CHANGE CURRENCY' },
      )
      if (!ok) return
      history.clear()
    }
    actions.updateProfile(draft)
  }

  return (
    <Section icon={Globe} title="Currency & format">
      <RegionFields idPrefix="settings" baseCurrency={draft.baseCurrency} locale={draft.locale} onChange={setDraft} />
      {currencyChanged && <p className="text-[11px] leading-snug text-warn">Changing the currency does not convert typed balances, and clears the recorded history (it is in {profile.baseCurrency}).</p>}
      <div className="flex gap-2">
        <GhostButton onClick={apply} disabled={!changed}>
          APPLY
        </GhostButton>
        {changed && (
          <GhostButton onClick={() => setDraft({ baseCurrency: profile.baseCurrency, locale: profile.locale })}>
            CANCEL
          </GhostButton>
        )}
      </div>
    </Section>
  )
}

// Names are edited locally and saved when you leave the field (an empty name mid-typing must not be "fixed" on every keystroke).
function AccountsSection() {
  const { portfolios, actions } = usePortfolioContext()
  const ask = useConfirm()
  const [names, setNames] = useState({})
  const rows = portfolios.map((p) => ({ key: p.id, name: names[p.id] ?? p.name, kind: p.kind, accent: p.accent }))

  const commitName = (id) => {
    if (names[id] == null) return
    const name = names[id].trim()
    if (name) actions.updateAccount(id, { name })
    setNames((n) => {
      const next = { ...n }
      delete next[id]
      return next
    })
  }
  const remove = async (id) => {
    const p = portfolios.find((x) => x.id === id)
    const n = p.holdings.length
    if (await ask(`Remove "${p.name}"${n ? ` and its ${n} position${n === 1 ? '' : 's'}` : ''}? Its balances are lost too. Export a backup first if unsure.`, { confirmLabel: 'REMOVE' })) actions.removeAccount(id)
  }

  return (
    <Section icon={Landmark} title="Accounts">
      <p className="text-[11px] leading-snug text-ink-dim">One entry per bank, broker or wallet. Rename them, pick a type and colour, or add more. Balances and positions are edited from the Portfolios panel.</p>
      <AccountsEditor
        accounts={rows}
        onChange={(id, patch) => (patch.name != null ? setNames((n) => ({ ...n, [id]: patch.name })) : actions.updateAccount(id, patch))}
        onCommitName={commitName}
        onAdd={() => actions.addAccount({ name: `Account ${portfolios.length + 1}`, kind: 'brokerage' })}
        onRemove={remove}
      />
    </Section>
  )
}

function TargetSection() {
  const { settings, update } = useSettings()
  const targets = parseTargets(settings.targets)
  return (
    <Section icon={Target} title="Target allocation · %">
      <div className="grid grid-cols-2 gap-3">
        {ASSET_CLASSES.map((c) => (
          <Field key={c} label={CLASS_META[c].label} htmlFor={`tgt-${c}`}>
            <input id={`tgt-${c}`} className={`${inputCls} tabular-nums`} inputMode="decimal" placeholder="-" value={settings.targets[c]} onChange={(e) => update({ targets: { ...settings.targets, [c]: e.target.value } })} />
          </Field>
        ))}
      </div>
      <p className={`text-[11px] ${targets && !targets.valid ? 'text-warn' : 'text-ink-dim'}`}>
        {targets ? `Sum: ${targets.sum}%${targets.valid ? ' ✓' : ' - must total 100'}` : 'Optional. Used by the terminal command "rebalance".'}
      </p>
    </Section>
  )
}

export default function AccountsTab() {
  return (
    <>
      <RegionSection />
      <AccountsSection />
      <TargetSection />
    </>
  )
}
