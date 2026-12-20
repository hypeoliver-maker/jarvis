import { Plus, X } from 'lucide-react'
import { ACCENTS, ACCOUNT_KINDS, MAX_ACCOUNTS } from '../../../core/config/profile.js'
import { GhostButton, inputBase } from '../ui/Controls.jsx'

// The list of accounts (name, kind, colour). Controlled: the setup wizard edits a draft, Settings edits the saved
// accounts - both pass the same shape and handlers. `accounts` = [{ key, name, kind, accent }].
export default function AccountsEditor({ accounts, onChange, onAdd, onRemove, onCommitName }) {
  const next = (a) => ACCENTS[(Math.max(0, ACCENTS.indexOf(a.accent)) + 1) % ACCENTS.length]
  return (
    <div className="space-y-2">
      <ul className="space-y-1.5">
        {accounts.map((a) => (
          <li key={a.key} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChange(a.key, { accent: next(a) })}
              className="h-7 w-7 shrink-0 border border-line-hi transition-transform hover:scale-105 focus-visible:outline focus-visible:outline-arc"
              style={{ background: a.accent, boxShadow: `0 0 10px -2px ${a.accent}` }}
              aria-label={`Change colour of ${a.name || 'account'}`}
              title="Change colour"
            />
            <input className={`${inputBase} min-w-0 flex-1`} value={a.name} maxLength={40} onChange={(e) => onChange(a.key, { name: e.target.value })} onBlur={() => onCommitName?.(a.key)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} placeholder="Account name" aria-label="Account name" />
            <select className={`${inputBase} w-40 shrink-0`} value={a.kind} onChange={(e) => onChange(a.key, { kind: e.target.value })} aria-label={`Type of ${a.name || 'account'}`}>
              {ACCOUNT_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onRemove(a.key)}
              disabled={accounts.length <= 1}
              className="p-1.5 text-ink-dim transition-colors hover:text-loss disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:text-ink-dim"
              aria-label={`Remove ${a.name || 'account'}`}
              title={accounts.length <= 1 ? 'At least one account is needed' : 'Remove'}
            >
              <X size={14} />
            </button>
          </li>
        ))}
      </ul>
      <GhostButton icon={Plus} onClick={onAdd} disabled={accounts.length >= MAX_ACCOUNTS}>
        ADD ACCOUNT
      </GhostButton>
    </div>
  )
}
