// Number and date formatting. The user's locale and base currency are app-wide facts set once by the app
// (configureFormat) - core code just formats. Defaults are neutral (en-US / USD) until configured.

let locale = 'en-US'
let baseCurrency = 'USD'
let money0 = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 })

/** Called by the app when the profile loads or changes. An unsupported locale falls back to en-US. */
export function configureFormat({ locale: l, currency } = {}) {
  if (l) {
    try {
      money0 = new Intl.NumberFormat(l, { maximumFractionDigits: 0 })
      locale = l
    } catch {
      money0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
      locale = 'en-US'
    }
  }
  if (currency) baseCurrency = currency
}

export const getBaseCurrency = () => baseCurrency

/** The grouping and decimal characters of the configured locale ("." and "," for da-DK). */
export function numberSeparators() {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5)
  return { group: parts.find((p) => p.type === 'group')?.value ?? ',', decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.' }
}

/** 1234567.8 -> "1,234,568 USD" (grouping follows the configured locale; the currency is shown as its code). */
export const formatMoney = (n, currency = baseCurrency) => `${money0.format(n ?? 0)} ${currency}`

export const formatSigned = (n, currency = baseCurrency) => `${n > 0 ? '+' : ''}${formatMoney(n, currency)}`

export const formatPct = (ratio, { sign = true } = {}) =>
  ratio == null ? '-' : `${sign && ratio > 0 ? '+' : ''}${(ratio * 100).toFixed(2)}%`

export const formatShare = (weight) => `${(weight * 100).toFixed(1)}%`

export const formatNumber = (n, opts) => Number(n).toLocaleString(locale, opts)
export const formatDate = (t, opts) => new Date(t).toLocaleDateString(locale, opts)
export const formatDateTime = (t, opts) => new Date(t).toLocaleString(locale, opts)

export const trendClass = (n) => (n > 0 ? 'text-gain' : n < 0 ? 'text-loss' : 'text-ink-dim')

/**
 * Parses user-typed amounts. Blank -> 0. Accepts "1234.5", "1234,5" and "1.234,56";
 * a lone dot is a decimal point. Returns NaN when unparseable (callers must check).
 */
export function parseAmount(input) {
  const s = String(input ?? '').replace(/[\s ]/g, '')
  if (s === '') return 0
  const normalised = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s
  return /^\d*\.?\d+$|^\d+\.$/.test(normalised) ? Number(normalised) : NaN
}
