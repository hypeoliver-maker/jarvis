import { resolveInstrument } from './resolve.js'

/**
 * Identifies each target from core/lib/repair.js, with evidence (see resolve.js), and says what to change:
 *   { ticker }      a listing shown to be the same instrument: switch the position to live pricing (keeps quantity, cost, name)
 *   { unresolved }  no listing could be shown to be it: record why. A snapshot keeps its value; a market ticker that contradicts the file
 *                   (or has no price) stops being used - the position is reported as unpriced rather than priced with a wrong instrument.
 * @returns {Promise<{ fixes: { portfolioId: string, holdingId: string, ticker?: string, unresolved?: string }[], retry: string[] }>}
 *          `retry` = holdings that could not be checked (Yahoo unreachable): try again later
 */
export async function findFixes(targets, { signal, fetchImpl } = {}) {
  const fixes = []
  const retry = []
  for (const t of targets) {
    const r = await resolveInstrument({ name: t.name, currency: t.currency, symbol: t.symbol }, { signal, fetchImpl })
    const at = { portfolioId: t.portfolioId, holdingId: t.holdingId }
    if (r.status === 'error') retry.push(t.holdingId)
    else if (r.status === 'resolved') {
      if (r.ticker !== t.current || t.flagged) fixes.push({ ...at, ticker: r.ticker }) // also clears an earlier "unresolved"
    } else {
      const reason = t.conflict ? `${t.current}: ${t.conflict}. ${r.reason}` : r.reason
      if (reason !== t.flagged) fixes.push({ ...at, unresolved: reason })
    }
  }
  return { fixes, retry }
}
