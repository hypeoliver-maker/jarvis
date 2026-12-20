import { COMMODITIES, SENTINELS } from '../config/commodities.js'
import { fetchYahoo } from './prices/yahoo.js'

// Live commodity futures and the market "sentinels" (indices, VIX), both from Yahoo's chart endpoint. Sparklines are 5 days of hourly closes.
// Nothing is invented: a symbol that fails is simply missing from the result (and counted).

const change = (q) => (q.prevClose > 0 ? q.price / q.prevClose - 1 : 0)

/**
 * @param ids commodity ids from config/commodities.js, in display order
 * @returns {Promise<{ rows: {id, symbol, name, short, unit, group, price, prevClose, changePct, series: number[], asOf: number}[], missing: number, errors: string[] }>}
 */
export async function fetchCommodities(ids, signal) {
  const defs = ids.map((id) => COMMODITIES.find((c) => c.id === id)).filter(Boolean)
  if (!defs.length) return { rows: [], missing: 0, errors: [] }
  const { quotes, errors } = await fetchYahoo(defs.map((d) => ({ key: d.id, providerId: d.symbol })), signal, { series: true })
  const rows = defs.filter((d) => quotes[d.id]).map((d) => ({ ...d, price: quotes[d.id].price, prevClose: quotes[d.id].prevClose, changePct: change(quotes[d.id]), series: quotes[d.id].series ?? [], asOf: quotes[d.id].asOf }))
  if (!rows.length) throw new Error(errors[0] ?? 'Commodity quotes unavailable')
  return { rows, missing: defs.length - rows.length, errors }
}

/** @returns {Promise<{ rows: {symbol, name, kind, price, changePct, asOf}[] }>} - empty (not an error) when Yahoo has nothing, so alerts simply see no shocks. */
export async function fetchSentinels(signal) {
  const { quotes } = await fetchYahoo(SENTINELS.map((s) => ({ key: s.symbol, providerId: s.symbol })), signal)
  return { rows: SENTINELS.filter((s) => quotes[s.symbol]).map((s) => ({ ...s, price: quotes[s.symbol].price, changePct: change(quotes[s.symbol]), asOf: quotes[s.symbol].asOf })) }
}
