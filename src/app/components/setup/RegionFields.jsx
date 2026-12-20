import { useMemo } from 'react'
import { CURRENCIES, currencyName, LOCALES, SUGGESTED_LOCALE } from '../../../core/config/currencies.js'
import { Field, inputCls } from '../ui/Controls.jsx'

const languageName = (tag) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}
const sample = (tag) => new Intl.NumberFormat(tag).format(1234567.89)

// Base currency + number/date format, with a live preview. Used by the setup wizard and by Settings.
// Picking a currency also switches the format to that currency's usual one - unless the user chose a custom format.
export default function RegionFields({ baseCurrency, locale, onChange, idPrefix = 'region' }) {
  const locales = useMemo(() => (LOCALES.includes(locale) ? LOCALES : [locale, ...LOCALES]), [locale])
  const pickCurrency = (code) => onChange({ baseCurrency: code, locale: locale === SUGGESTED_LOCALE[baseCurrency] ? (SUGGESTED_LOCALE[code] ?? locale) : locale })

  const money = `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(1234567)} ${baseCurrency}`
  const date = new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Base currency" htmlFor={`${idPrefix}-cur`} hint="Everything is valued and totalled in this currency.">
          <select id={`${idPrefix}-cur`} className={inputCls} value={baseCurrency} onChange={(e) => pickCurrency(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c} · {currencyName(c)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Number & date format" htmlFor={`${idPrefix}-loc`} hint="Decimal and thousands separators, month names.">
          <select id={`${idPrefix}-loc`} className={inputCls} value={locale} onChange={(e) => onChange({ baseCurrency, locale: e.target.value })}>
            {locales.map((l) => (
              <option key={l} value={l}>
                {languageName(l)} · {sample(l)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <p className="border border-arc/15 bg-arc/5 px-3 py-2 text-[11px] text-ink-dim">
        Preview: <span className="tabular-nums text-ink">{money}</span> · <span className="text-ink">{date}</span>
      </p>
    </div>
  )
}
