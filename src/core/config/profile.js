// The user's "profile": which accounts they track, in what currency, where they invest. Everything here is a
// starting point offered by the setup wizard; nothing is assumed silently.

export const MAX_ACCOUNTS = 12

/** What an account is. `crypto` makes imports default to the crypto asset class. */
export const ACCOUNT_KINDS = [
  { id: 'bank', label: 'Bank / savings' },
  { id: 'brokerage', label: 'Brokerage' },
  { id: 'retirement', label: 'Retirement / tax-advantaged' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'other', label: 'Other' },
]
export const KIND_IDS = ACCOUNT_KINDS.map((k) => k.id)

/** Kinds used by earlier versions of the app. */
export const LEGACY_KIND = { depot: 'brokerage', ask: 'brokerage', risk: 'brokerage' }

export const ACCENTS = ['#38e1ff', '#3dffa2', '#5aa2ff', '#c084fc', '#ffb547', '#ff4d6a', '#7df3ff', '#ff8ad8', '#b6ff5a', '#ffd166', '#8b7cff', '#ff9f6b']

export const SETUP_PRESETS = [
  { id: 'single', label: 'One portfolio', accounts: [{ name: 'Main portfolio', kind: 'brokerage' }] },
  {
    id: 'trio',
    label: 'Bank + brokerage + crypto',
    accounts: [{ name: 'Bank', kind: 'bank' }, { name: 'Brokerage', kind: 'brokerage' }, { name: 'Crypto', kind: 'crypto' }],
  },
  {
    id: 'retirement',
    label: 'Retirement + taxable + savings + crypto',
    accounts: [{ name: 'Retirement', kind: 'retirement' }, { name: 'Taxable brokerage', kind: 'brokerage' }, { name: 'Savings', kind: 'bank' }, { name: 'Crypto', kind: 'crypto' }],
  },
]

export const slugify = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'account'

/** `base`, else `base-2`, `base-3`... not in `taken` (a Set or array of ids). */
export function uniqueId(base, taken) {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}

// ---- where the user invests: exchanges shown in Market status and a starter watchlist -----------------------------
export const US_WATCHLIST = ['AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL', 'META', 'AMD', 'NFLX', 'AVGO', 'JPM']

const REGIONS = {
  DKK: { exchanges: ['nyse', 'cph', 'xetra', 'lse', 'tse'], watchlist: ['NOVO-B.CO', 'DSV.CO', 'MAERSK-B.CO', 'VWS.CO', 'CARL-B.CO', 'PNDORA.CO'] },
  SEK: { exchanges: ['nyse', 'sto', 'xetra', 'lse', 'tse'], watchlist: ['VOLV-B.ST', 'ERIC-B.ST', 'ATCO-A.ST', 'INVE-B.ST'] },
  NOK: { exchanges: ['nyse', 'ose', 'xetra', 'lse', 'tse'], watchlist: ['EQNR.OL', 'DNB.OL', 'MOWI.OL'] },
  EUR: { exchanges: ['xetra', 'euronext', 'nyse', 'lse', 'tse'], watchlist: ['SAP.DE', 'ASML.AS', 'MC.PA', 'SIE.DE'] },
  GBP: { exchanges: ['lse', 'nyse', 'xetra', 'tse', 'hkex'], watchlist: ['AZN.L', 'SHEL.L', 'HSBA.L', 'ULVR.L'] },
  CHF: { exchanges: ['six', 'nyse', 'xetra', 'lse', 'tse'], watchlist: ['NESN.SW', 'NOVN.SW', 'ROG.SW'] },
  CAD: { exchanges: ['tsx', 'nyse', 'lse', 'xetra', 'tse'], watchlist: ['RY.TO', 'SHOP.TO', 'ENB.TO'] },
  AUD: { exchanges: ['asx', 'nyse', 'lse', 'tse', 'hkex'], watchlist: ['BHP.AX', 'CBA.AX', 'CSL.AX'] },
  JPY: { exchanges: ['tse', 'nyse', 'hkex', 'lse', 'xetra'], watchlist: ['7203.T', '6758.T', '9984.T'] },
}
const DEFAULT_REGION = { exchanges: ['nyse', 'lse', 'xetra', 'tse', 'hkex'], watchlist: [] }

/** Suggested exchanges + watchlist for a base currency: US mega-caps plus a few local names. */
export function regionDefaults(baseCurrency) {
  const r = REGIONS[baseCurrency] ?? DEFAULT_REGION
  return { exchanges: [...r.exchanges], watchlist: [...new Set([...US_WATCHLIST, ...r.watchlist])] }
}
