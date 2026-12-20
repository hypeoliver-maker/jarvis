import { ASSET_CLASSES } from './portfolios.js'
import { NEWS_SOURCES } from './newsSources.js'
import { US_WATCHLIST } from './profile.js'
import { EXCHANGES } from '../lib/markets.js'
import { COMMODITY_IDS, DEFAULT_COMMODITIES, MAX_COMMODITIES } from './commodities.js'
import { DEFAULT_STT_SETTINGS, sanitizeSttSettings } from './stt.js'

const DEFAULT_WATCHLIST = US_WATCHLIST
const EXCHANGE_IDS = EXCHANGES.map((e) => e.id)
const DEFAULT_EXCHANGES = ['nyse', 'lse', 'xetra', 'tse', 'hkex']
// Settings saved before exchanges were selectable always showed these five.
const LEGACY_EXCHANGES = ['nyse', 'cph', 'xetra', 'lse', 'tse']

export const REFRESH_OPTIONS = [30, 60, 120, 300] // seconds
const ALERT_LEVELS = ['critical', 'high', 'watch'] // minimum severity shown, strictest first

export const DEFAULT_SETTINGS = {
  clock24h: true,
  showSeconds: true,
  animations: true,
  estimatedHistory: true, // fill the chart before the first recorded point with an ESTIMATED back-calculation
  refreshSec: 60,
  watchlist: DEFAULT_WATCHLIST,
  exchanges: DEFAULT_EXCHANGES, // Market status tiles, in this order
  commodities: DEFAULT_COMMODITIES, // Commodities panel rows, in this order
  alerts: { enabled: true, minSeverity: 'critical' }, // macro & market-crash alert strip: only world-scale events by default (see core/lib/alerts.js)
  mail: { show: true }, // the mail indicator in the top bar (the Gmail integration itself is a placeholder for now)
  newsSources: Object.fromEntries(NEWS_SOURCES.map((s) => [s.id, true])),
  targets: Object.fromEntries(ASSET_CLASSES.map((c) => [c, ''])), // target allocation in %, optional
  stt: DEFAULT_STT_SETTINGS, // voice input (see core/config/stt.js)
}

const TICKER = /^[A-Z0-9.\-^=]{1,15}$/

export const normalizeTicker = (s) => String(s ?? '').trim().toUpperCase()
export const isValidTicker = (s) => TICKER.test(s)

/** Merges stored settings over the defaults, discarding anything malformed. */
export function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {}
  const d = DEFAULT_SETTINGS
  const watchlist = Array.isArray(s.watchlist) ? [...new Set(s.watchlist.map(normalizeTicker).filter(isValidTicker))].slice(0, 40) : d.watchlist
  return {
    clock24h: typeof s.clock24h === 'boolean' ? s.clock24h : d.clock24h,
    showSeconds: typeof s.showSeconds === 'boolean' ? s.showSeconds : d.showSeconds,
    animations: typeof s.animations === 'boolean' ? s.animations : d.animations,
    estimatedHistory: typeof s.estimatedHistory === 'boolean' ? s.estimatedHistory : d.estimatedHistory,
    refreshSec: REFRESH_OPTIONS.includes(s.refreshSec) ? s.refreshSec : d.refreshSec,
    watchlist,
    exchanges: Array.isArray(s.exchanges) ? [...new Set(s.exchanges.filter((id) => EXCHANGE_IDS.includes(id)))].slice(0, 8) : Object.keys(s).length ? LEGACY_EXCHANGES : d.exchanges,
    commodities: Array.isArray(s.commodities) ? [...new Set(s.commodities.filter((id) => COMMODITY_IDS.includes(id)))].slice(0, MAX_COMMODITIES) : d.commodities,
    alerts: { enabled: typeof s.alerts?.enabled === 'boolean' ? s.alerts.enabled : d.alerts.enabled, minSeverity: ALERT_LEVELS.includes(s.alerts?.minSeverity) ? s.alerts.minSeverity : d.alerts.minSeverity },
    mail: { show: typeof s.mail?.show === 'boolean' ? s.mail.show : d.mail.show },
    newsSources: Object.fromEntries(NEWS_SOURCES.map((n) => [n.id, typeof s.newsSources?.[n.id] === 'boolean' ? s.newsSources[n.id] : true])),
    targets: Object.fromEntries(ASSET_CLASSES.map((c) => [c, typeof s.targets?.[c] === 'string' ? s.targets[c] : ''])),
    stt: sanitizeSttSettings(s.stt),
  }
}
