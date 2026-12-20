/**
 * Yahoo ticker -> Finnhub symbol, or null when Finnhub's free plan can't serve it.
 * Free plan = US listings only, so anything with an exchange suffix (NOVO-B.CO, VWCE.DE), an
 * index/futures marker (^GSPC, ES=F) or a crypto pair (BTC-USD) is left to Yahoo.
 */
export function toFinnhubSymbol(providerId) {
  const s = String(providerId ?? '').trim().toUpperCase()
  if (/^[A-Z]{1,5}$/.test(s)) return s
  const cls = /^([A-Z]{1,5})-([A-Z])$/.exec(s) // share class: BRK-B -> BRK.B
  return cls ? `${cls[1]}.${cls[2]}` : null
}
