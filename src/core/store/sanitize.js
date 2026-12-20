import { ASSET_CLASSES, POSITION_CLASSES, PRICE_SOURCES } from '../config/portfolios.js'
import { CURRENCIES, isCurrency, isLocale, SUGGESTED_LOCALE } from '../config/currencies.js'
import { fixMojibake } from '../lib/instrument.js'
import { ACCENTS, KIND_IDS, LEGACY_KIND, MAX_ACCOUNTS, slugify, uniqueId } from '../config/profile.js'

// Everything that enters state (app storage, JSON import, modal save, the setup wizard) passes through here,
// so the reducer and valuation code can assume well-formed data.

const amount = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const text = (v, max) => String(v ?? '').trim().slice(0, max)

export function sanitizeHolding(raw, fallbackCurrency = 'USD') {
  if (!raw || typeof raw !== 'object') return null
  const source = PRICE_SOURCES.includes(raw.source) ? raw.source : 'yahoo'
  let providerId = String(raw.providerId ?? '').trim()
  if (!providerId) return null
  if (source === 'manual') providerId = fixMojibake(providerId) // a snapshot's id IS its name
  if (source === 'yahoo') providerId = providerId.toUpperCase()
  if (source === 'coingecko') providerId = providerId.toLowerCase()

  const quantity = amount(raw.quantity)
  if (quantity <= 0) return null

  const holding = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : crypto.randomUUID(),
    providerId,
    name: fixMojibake(String(raw.name ?? '').trim()),
    assetClass: POSITION_CLASSES.includes(raw.assetClass) ? raw.assetClass : source === 'coingecko' ? 'crypto' : 'stock',
    source,
    currency: CURRENCIES.includes(raw.currency) ? raw.currency : fallbackCurrency,
    quantity,
  }
  if (source === 'manual') {
    const manualPrice = amount(raw.manualPrice)
    if (manualPrice <= 0) return null
    holding.manualPrice = manualPrice
    if (Number.isFinite(raw.importedAt) && raw.importedAt > 0) holding.importedAt = raw.importedAt // when a CSV snapshot was taken
  }
  const avgCost = amount(raw.avgCost) // per unit, in the holding's currency (from a CSV import)
  if (avgCost > 0) holding.avgCost = avgCost
  // Why this position could not be matched to live market data (core/services/prices/resolve.js). Shown on the position; a Yahoo position
  // marked this way is NOT priced - a wrong or unproven ticker is never used.
  const unresolved = text(raw.unresolved, 240)
  if (unresolved) holding.unresolved = unresolved
  return holding
}

export function sanitizeBalances(raw) {
  return Object.fromEntries(ASSET_CLASSES.map((c) => [c, amount(raw?.[c])]))
}

/** One account's identity: { id, name, kind, note, accent }. `taken` = ids already used. */
export function sanitizeAccount(raw, index, taken = []) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const name = text(r.name, 40) || `Account ${index + 1}`
  const kind = KIND_IDS.includes(r.kind) ? r.kind : (LEGACY_KIND[r.kind] ?? 'other')
  const wanted = text(r.id, 40) && /^[\p{L}\p{N}_-]+$/u.test(r.id) ? r.id : slugify(name)
  return {
    id: uniqueId(wanted, taken),
    name,
    kind,
    note: text(r.note, 60),
    accent: /^#[0-9a-f]{6}$/i.test(r.accent) ? r.accent : ACCENTS[index % ACCENTS.length],
  }
}

/** The user's accounts (1..MAX_ACCOUNTS), each with balances and positions. Unknown / duplicate entries are dropped. */
export function sanitizePortfolios(rawList, fallbackCurrency = 'USD') {
  const list = Array.isArray(rawList) ? rawList.filter((p) => p && typeof p === 'object') : []
  const out = []
  for (const raw of list.slice(0, MAX_ACCOUNTS)) {
    const def = sanitizeAccount(raw, out.length, out.map((p) => p.id))
    out.push({
      ...def,
      balances: sanitizeBalances(raw.balances),
      holdings: (Array.isArray(raw.holdings) ? raw.holdings : []).map((h) => sanitizeHolding(h, fallbackCurrency)).filter(Boolean),
    })
  }
  return out
}

/** { baseCurrency, locale } - the currency everything is valued in and how numbers/dates are written. */
export function sanitizeProfile(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const baseCurrency = isCurrency(r.baseCurrency) ? r.baseCurrency : 'USD'
  const locale = isLocale(r.locale) ? r.locale : (SUGGESTED_LOCALE[baseCurrency] ?? 'en-US')
  return { baseCurrency, locale }
}
