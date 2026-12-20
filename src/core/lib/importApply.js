const round2 = (n) => Math.round(n * 100) / 100

/**
 * Turns a sanitized import result into what gets saved for one portfolio.
 * The file is the source of truth for that portfolio: its positions replace the old ones and the
 * hand-typed Stocks/ETFs/Crypto balances are zeroed (else the same money would be counted twice),
 * except where the file itself provides a balance (a free-text note) or cash.
 *
 * @param result   response of the local-import endpoint (ok === true)
 * @param current  the portfolio as it is now
 * @param toBase   FX map { USD: 1.08, ... } (1 unit = x base currency) for converting cash in other currencies
 * @param base     the base currency (cash in it needs no rate)
 */
export function computeImport(result, current, toBase = {}, base) {
  const cashByCurrency = result.cashByCurrency ?? {}
  let cash = 0
  const missing = []
  for (const [cur, amount] of Object.entries(cashByCurrency)) {
    const rate = cur === base ? 1 : toBase[cur]
    if (rate == null) missing.push(cur)
    else cash += amount * rate
  }
  const hasCash = Object.keys(cashByCurrency).length > 0

  const balances = { stock: 0, etf: 0, crypto: 0, cash: hasCash ? round2(cash) : current.balances.cash }
  for (const [cls, value] of Object.entries(result.balancesBase ?? {})) balances[cls] = round2(value)

  return {
    balances,
    holdings: result.holdings,
    cash: { has: hasCash, base: round2(cash), missing },
    replacedBalance: current.balances.stock + current.balances.etf + current.balances.crypto,
    replacedPositions: current.holdings.length,
  }
}

/** Rough size of a result in the base currency, for summaries (file values converted with the given rates). */
export function estimateValueBase(result, toBase = {}, base) {
  let total = 0
  for (const r of result.rows ?? []) {
    if (r.value == null) continue
    const rate = r.valueCurrency === base ? 1 : toBase[r.valueCurrency]
    if (rate != null) total += r.value * rate
  }
  for (const v of Object.values(result.balancesBase ?? {})) total += v
  for (const [cur, v] of Object.entries(result.cashByCurrency ?? {})) total += v * (cur === base ? 1 : (toBase[cur] ?? 0))
  return Math.round(total)
}
