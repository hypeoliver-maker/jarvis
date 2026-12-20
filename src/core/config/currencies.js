// Currencies JARVIS can use as the base currency or hold positions in: the ones Frankfurter (ECB reference rates) serves.

export const CURRENCIES = [
  'AUD', 'BGN', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'IDR', 'ILS', 'INR', 'ISK',
  'JPY', 'KRW', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'RON', 'SEK', 'SGD', 'THB', 'TRY', 'USD', 'ZAR',
]

export const isCurrency = (c) => CURRENCIES.includes(c)

/** Display name via Intl (falls back to the code). */
export function currencyName(code, locale = 'en') {
  try {
    return new Intl.DisplayNames([locale], { type: 'currency' }).of(code) ?? code
  } catch {
    return code
  }
}

// Approximate value of one unit in USD. ONLY the offline fallback when the FX service is unreachable
// (results are flagged source: 'fallback'); live rates always replace it.
const APPROX_USD = {
  USD: 1, EUR: 1.166, GBP: 1.34, DKK: 0.156, NOK: 0.097, SEK: 0.105, CHF: 1.25, JPY: 0.0067, CAD: 0.73, AUD: 0.65,
  NZD: 0.6, CNY: 0.138, HKD: 0.128, SGD: 0.74, INR: 0.012, KRW: 0.00073, BRL: 0.18, MXN: 0.055, PLN: 0.27, CZK: 0.043,
  HUF: 0.0027, ZAR: 0.055, TRY: 0.03, ILS: 0.27, THB: 0.028, IDR: 0.000062, MYR: 0.22, PHP: 0.017, RON: 0.23, BGN: 0.6, ISK: 0.0072,
}

/** { USD: x, ... } = how many `base` one unit of each currency is worth, approximately. */
export function approxToBase(base) {
  const b = APPROX_USD[base] ?? 1
  return Object.fromEntries(CURRENCIES.map((c) => [c, APPROX_USD[c] / b]))
}

/** Currencies whose home number format writes 1.234,56 (used to read ambiguous typed amounts like "10,000"). */
export const COMMA_DECIMAL = new Set(['DKK', 'SEK', 'NOK', 'EUR', 'PLN', 'CZK', 'HUF', 'RON', 'BGN', 'BRL', 'TRY', 'ISK', 'IDR'])

/** Suggested number/date locale for a base currency (the user can change it). */
export const SUGGESTED_LOCALE = {
  USD: 'en-US', GBP: 'en-GB', EUR: 'de-DE', DKK: 'da-DK', SEK: 'sv-SE', NOK: 'nb-NO', CHF: 'de-CH', JPY: 'ja-JP', CAD: 'en-CA', AUD: 'en-AU',
  NZD: 'en-NZ', INR: 'en-IN', BRL: 'pt-BR', PLN: 'pl-PL', CZK: 'cs-CZ', HUF: 'hu-HU', CNY: 'zh-CN', KRW: 'ko-KR', MXN: 'es-MX', ZAR: 'en-ZA',
  SGD: 'en-SG', HKD: 'en-HK', ISK: 'is-IS', TRY: 'tr-TR', ILS: 'he-IL', THB: 'th-TH', IDR: 'id-ID', MYR: 'ms-MY', PHP: 'en-PH', RON: 'ro-RO', BGN: 'bg-BG',
}

/** Locales offered in the pickers (any valid BCP-47 tag also works when imported from a backup). */
export const LOCALES = [
  'en-US', 'en-GB', 'en-CA', 'en-AU', 'en-IN', 'da-DK', 'sv-SE', 'nb-NO', 'fi-FI', 'de-DE', 'de-CH', 'fr-FR', 'es-ES', 'it-IT',
  'nl-NL', 'pl-PL', 'pt-BR', 'pt-PT', 'ja-JP', 'ko-KR', 'zh-CN',
]

export const isLocale = (l) => {
  if (typeof l !== 'string' || l.length > 20) return false
  try {
    return Intl.NumberFormat.supportedLocalesOf([l]).length > 0
  } catch {
    return false
  }
}
