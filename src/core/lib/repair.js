import { assessMatch } from './instrument.js'
import { looksLikeTicker, cleanTicker } from './tickers.js'
import { quoteKey } from './valuation.js'

// Positions that are not (or not provably) tied to the right live instrument:
//   - a market-data position with no price (a name typed as a ticker, a broker-style symbol Yahoo does not know),
//   - a market-data position whose ticker CONTRADICTS the description the file gave (see contradiction()),
//   - a snapshot left by a file import (a fixed value, no market price).
// Hand-priced positions (no importedAt) are the user's choice and are never touched. Pure.

/**
 * Does the market-data source describe the ticker as something the file's own words rule out? Only what actually distinguishes
 * instruments counts (share class, Accumulating vs a fund that is neither Acc nor UCITS) - never merely a different spelling of the name,
 * because companies get renamed (Novozymes -> Novonesis) and a correct ticker must not be second-guessed for that.
 * @returns {string | null} why, or null
 */
export function contradiction(holding, quote) {
  if (holding.source !== 'yahoo' || !holding.name || quote?.provider !== 'yahoo' || !(quote.longName || quote.name)) return null
  const verdict = assessMatch(holding.name, { names: [quote.longName, quote.name], symbol: holding.providerId }, { curated: true })
  return verdict.ok ? null : verdict.reasons.join('; ')
}

/**
 * @param {object[]} portfolios  saved state
 * @param {{ byPortfolio: { id: string, positions: { id: string, priced: boolean }[] }[] }} valuation
 * @param {Record<string, object>} [quotes]  the live quotes by quoteKey (for the contradiction check)
 * @returns {{ portfolioId: string, holdingId: string, name: string, currency: string, current: string | null, symbol: string | null, conflict: string | null, flagged: string | null }[]}
 *   `current` = the market-data ticker it has now; `symbol` = a ticker-shaped id the file itself gave (trusted, still checked for a price);
 *   `conflict` = why the current ticker contradicts the file; `flagged` = the "unresolved" reason already stored
 */
export function repairTargets(portfolios, valuation, quotes = {}) {
  const out = []
  for (const p of portfolios) {
    const positions = valuation?.byPortfolio.find((x) => x.id === p.id)?.positions ?? []
    for (const h of p.holdings) {
      const live = h.source === 'yahoo'
      const unpriced = positions.some((x) => x.id === h.id && !x.priced)
      const conflict = live ? contradiction(h, quotes[quoteKey(h)]) : null
      if (!(live ? unpriced || conflict : h.source === 'manual' && h.importedAt)) continue
      const given = live && !conflict ? cleanTicker(h.providerId) : null
      out.push({ portfolioId: p.id, holdingId: h.id, name: h.name || h.providerId, currency: h.currency, current: live ? h.providerId : null, symbol: looksLikeTicker(given) ? given : null, conflict, flagged: h.unresolved ?? null })
    }
  }
  return out
}
