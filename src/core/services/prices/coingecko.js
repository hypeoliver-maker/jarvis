// Crypto via CoinGecko's public "simple/price" endpoint (CORS-enabled, no key, ~30 req/min).
// One batched request covers every coin + quote currency we hold.

import { platform } from '../../../platform/index.js'
import { fetchResilient } from '../../lib/http.js'

/** 24 h change in % -> the price 24 h ago. Guards a nonsense change (<= -100 %) that would divide by zero or go negative. */
export const prevCloseFrom = (price, changePct) => (Number.isFinite(changePct) && changePct > -100 ? price / (1 + changePct / 100) : price)

/** @param requests {key, providerId, currency}[] */
export async function fetchCoinGecko(requests, signal) {
  if (!requests.length) return { quotes: {}, errors: [] }

  const ids = [...new Set(requests.map((r) => r.providerId))]
  const vs = [...new Set(requests.map((r) => r.currency.toLowerCase()))]
  const url = platform.http.url('coingecko', `/simple/price?ids=${ids.join(',')}&vs_currencies=${vs.join(',')}&include_24hr_change=true&include_last_updated_at=true`)

  try {
    const res = await fetchResilient((...a) => platform.http.fetch(...a), url, { signal })
    if (!res.ok) throw new Error(`coingecko: HTTP ${res.status}`)
    const data = await res.json()

    const quotes = {}
    const errors = []
    for (const { key, providerId, currency } of requests) {
      const c = currency.toLowerCase()
      const price = data?.[providerId]?.[c]
      if (!Number.isFinite(price) || price <= 0) {
        errors.push(`coingecko ${providerId}/${currency}: no price`)
        continue
      }
      quotes[key] = {
        price,
        prevClose: prevCloseFrom(price, data[providerId][`${c}_24h_change`]),
        currency,
        asOf: (data[providerId].last_updated_at ?? Date.now() / 1000) * 1000,
        provider: 'coingecko',
        live: true,
      }
    }
    return { quotes, errors }
  } catch (e) {
    return { quotes: {}, errors: e.name === 'AbortError' ? [] : [e.message.startsWith('coingecko') ? e.message : `coingecko: ${e.message}`] }
  }
}
