import { fold } from './instrument.js'

// Company name / broker-style symbol -> Yahoo ticker candidates. Pure (no network).
//
// The dictionary is a source of CANDIDATES, not answers: core/services/prices/resolve.js still checks each one against what the market-data
// source says about the listing (currency, share class, ...). It holds plain company names only - never funds or ETFs (there are many
// near-identical ones: a US-domiciled IVV is not a UCITS accumulating S&P 500 fund) - and a company with several share classes
// is listed only WITH its class ("maersk a" / "maersk b"), because "Mærsk" alone does not say which one is meant. A name matches an alias
// only when it EQUALS it (after normName): never by prefix.

// Aliases are compared after normName(): lower case, no punctuation, no legal suffixes ("Inc", "Corp", "A/S", "Class B" ...).
const NAME_TO_TICKER = {
  // tech, compute and AI infrastructure
  nvidia: 'NVDA', 'advanced micro devices': 'AMD', amd: 'AMD', intel: 'INTC', micron: 'MU', 'micron technology': 'MU', broadcom: 'AVGO', qualcomm: 'QCOM', arm: 'ARM', 'arm holdings': 'ARM', marvell: 'MRVL', 'marvell technology': 'MRVL',
  'applied materials': 'AMAT', 'lam research': 'LRCX', asml: 'ASML', tsmc: 'TSM', 'taiwan semiconductor': 'TSM', 'taiwan semiconductor manufacturing': 'TSM', 'super micro computer': 'SMCI', supermicro: 'SMCI', vertiv: 'VRT', 'arista networks': 'ANET', 'dell technologies': 'DELL', dell: 'DELL', nokia: 'NOK', 'nokia oyj': 'NOK',
  'iren limited': 'IREN', iren: 'IREN', nebius: 'NBIS', 'nebius group': 'NBIS', coreweave: 'CRWV', 'bloom energy': 'BE', 'applied digital': 'APLD', 'constellation energy': 'CEG', vistra: 'VST', oklo: 'OKLO', nuscale: 'SMR', 'nuscale power': 'SMR',
  palantir: 'PLTR', 'palantir technologies': 'PLTR', snowflake: 'SNOW', oracle: 'ORCL', salesforce: 'CRM', adobe: 'ADBE', 'servicenow': 'NOW', crowdstrike: 'CRWD', datadog: 'DDOG', cloudflare: 'NET', shopify: 'SHOP', uber: 'UBER', 'uber technologies': 'UBER', airbnb: 'ABNB', spotify: 'SPOT', netflix: 'NFLX',
  apple: 'AAPL', microsoft: 'MSFT', alphabet: 'GOOGL', google: 'GOOGL', amazon: 'AMZN', 'amazon com': 'AMZN', 'meta platforms': 'META', meta: 'META', facebook: 'META', tesla: 'TSLA',
  lockheed: 'LMT', 'lockheed martin': 'LMT', rtx: 'RTX', raytheon: 'RTX', 'northrop grumman': 'NOC', 'general dynamics': 'GD', 'l3harris': 'LHX', 'l3harris technologies': 'LHX', aerovironment: 'AVAV', 'rocket lab': 'RKLB', 'rocket lab usa': 'RKLB', boeing: 'BA', 'huntington ingalls': 'HII', 'kratos defense': 'KTOS', 'kratos defense and security solutions': 'KTOS', kratos: 'KTOS',
  jpmorgan: 'JPM', 'jpmorgan chase': 'JPM', 'bank of america': 'BAC', 'goldman sachs': 'GS', 'morgan stanley': 'MS', visa: 'V', mastercard: 'MA', coinbase: 'COIN', 'coinbase global': 'COIN', robinhood: 'HOOD', 'robinhood markets': 'HOOD', microstrategy: 'MSTR', strategy: 'MSTR', 'berkshire hathaway': 'BRK-B',
  exxon: 'XOM', 'exxon mobil': 'XOM', chevron: 'CVX', walmart: 'WMT', costco: 'COST', 'costco wholesale': 'COST', disney: 'DIS', 'walt disney': 'DIS', 'coca cola': 'KO', pepsico: 'PEP', pfizer: 'PFE', 'eli lilly': 'LLY', unitedhealth: 'UNH', 'unitedhealth group': 'UNH', 'johnson and johnson': 'JNJ',
  'novo nordisk b': 'NOVO-B.CO', orsted: 'ORSTED.CO', vestas: 'VWS.CO', 'vestas wind systems': 'VWS.CO', 'maersk a': 'MAERSK-A.CO', 'maersk b': 'MAERSK-B.CO', 'carlsberg b': 'CARL-B.CO', dsv: 'DSV.CO', pandora: 'PNDORA.CO', 'danske bank': 'DANSKE.CO', genmab: 'GMAB.CO',
  demant: 'DEMANT.CO', 'coloplast b': 'COLO-B.CO', 'novonesis b': 'NSIS-B.CO', tryg: 'TRYG.CO', nkt: 'NKT.CO', iss: 'ISS.CO', 'rockwool b': 'ROCK-B.CO', 'jyske bank': 'JYSK.CO', 'ambu b': 'AMBU-B.CO', 'gn store nord': 'GN.CO',
}

const LEGAL = /\b(?:inc|incorporated|corp|corporation|co|company|plc|ltd|limited|llc|lp|ab|as|asa|oyj|nv|sa|ag|se|spa|holdings?|the|common stock|ordinary shares?|adr|ads)\b/g

/** "Johnson & Johnson, Inc." -> "johnson and johnson"; "Mærsk A" -> "maersk a" (the share class stays) */
export const normName = (s) =>
  fold(s)
    .replace(/\ba\/s\b/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(LEGAL, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const ALIASES = new Map(Object.entries(NAME_TO_TICKER).map(([alias, ticker]) => [normName(alias), ticker]))

/** The dictionary ticker for a company name - only when the (normalised) name EQUALS an alias, never by prefix - else null. */
export const lookupName = (name) => ALIASES.get(normName(name)) ?? null

// Bloomberg-style exchange codes ("GMAB DC", "NBIS US EQUITY") -> Yahoo suffix.
const BBG = { US: '', UN: '', UW: '', UQ: '', UA: '', UR: '', UP: '', DC: '.CO', FH: '.HE', SS: '.ST', NO: '.OL', LN: '.L', GY: '.DE', GR: '.DE', FP: '.PA', NA: '.AS', SW: '.SW', IM: '.MI', SM: '.MC', CT: '.TO', BB: '.BR', PL: '.LS', ID: '.IR', AV: '.VI' }
const US_PREFIX = /^(?:NASDAQ|NYSE|NYSEARCA|NYSEAMERICAN|AMEX|US|USA|OTC):/ // not BATS: "BATS:XLON" is the ticker BATS (British American Tobacco) on the London exchange

/**
 * Broker / data-vendor symbol styles -> a plain Yahoo-style ticker (upper case, trimmed):
 * "NBIS US" / "NBIS US EQUITY" / "NBIS.US" / "NASDAQ:NBIS" / "US:NBIS" -> NBIS, "GMAB DC" -> GMAB.CO. Anything else is returned as it came.
 * @returns {string|null} null for empty input
 */
export function cleanTicker(raw) {
  let t = String(raw ?? '').trim().toUpperCase()
  if (!t) return null
  t = t.replace(US_PREFIX, '').replace(/\s+EQUITY$/, '')
  const bbg = t.match(/^([A-Z0-9.\-]{1,10})\s+([A-Z]{2})$/)
  if (bbg && bbg[2] in BBG) return bbg[1] + BBG[bbg[2]]
  return t.replace(/\.(?:US|OQ|O|N)$/, '')
}

/** Does this already look like a symbol (one token, up to 6 characters plus an optional suffix), rather than a company name? */
export const looksLikeTicker = (t) => /^[A-Z0-9]{1,6}(?:[.\-][A-Z0-9]{1,4}){0,2}$/.test(String(t ?? ''))
