// A fake Yahoo for tests, replaying what the real service answered (captured from live queries): instrument metadata per ticker, and search
// results per phrase. Phrases that Yahoo answered with nothing ("iShares Core S&P 500 ETF USD Acc" finds NOTHING) are simply absent.
// Not used by the app.

const meta = (currency, longName, shortName, type, exchange = '') => ({ currency, longName, shortName, instrumentType: type, fullExchangeName: exchange, regularMarketPrice: 100 })

export const META = {
  IVV: meta('USD', 'iShares Core S&P 500 ETF', 'iShares Core S&P 500 ETF', 'ETF', 'NYSE Arca'),
  'SXR8.DE': meta('EUR', 'iShares Core S&P 500 UCITS ETF USD (Acc)', 'iShs VII-Core S&P 500 U.ETF   R', 'ETF', 'XETRA'),
  'CSPX.L': meta('USD', 'iShares Core S&P 500 UCITS ETF USD (Acc)', 'ISHARES VII PLC ISHRS CORE S&P', 'ETF', 'LSE'),
  'CSSPX.MI': meta('EUR', 'iShares Core S&P 500 UCITS ETF USD (Acc)', 'ISHARES CORE S&P 500 UCITS ETF', 'ETF', 'Milan'),
  'MAERSK-A.CO': meta('DKK', 'A.P. Møller - Mærsk A/S', 'A.P. Møller - Mærsk A A/S', 'EQUITY', 'Copenhagen'),
  'MAERSK-B.CO': meta('DKK', 'A.P. Møller - Mærsk A/S', 'A.P. Møller - Mærsk B A/S', 'EQUITY', 'Copenhagen'),
  AMKBY: meta('USD', 'A.P. Møller - Mærsk A/S', 'A.P. Moeller-Maersk A/S', 'EQUITY', 'OTC'),
  'BWIAM.ST': meta('DKK', 'Brightwater Indeks - Alle Markeder A5', 'BWIAM.ST', 'MUTUALFUND', 'Stockholm'),
  'BWIAM.CO': meta('DKK', 'Brightwater Indeks - Alle Markeder', 'Brightwater Indeks - Alle Marked', 'EQUITY', 'Copenhagen'),
  '0P0000BWX5.CO': meta('DKK', 'Brightwater Indeks - Alle Markeder B5', '0P0000BWX5.CO', 'MUTUALFUND', 'Copenhagen'),
  NOK: meta('USD', 'Nokia Oyj', 'Nokia Oyj', 'EQUITY', 'NYSE'),
  'NOKIA.HE': meta('EUR', 'Nokia Oyj', 'Nokia Oyj', 'EQUITY', 'Helsinki'),
  ANET: meta('USD', 'Arista Networks Inc.', 'Arista Networks Inc.', 'EQUITY', 'NYSE'),
  CEG: meta('USD', 'Constellation Energy Corporation', 'Constellation Energy Corporation', 'EQUITY', 'NYSE'),
  'CEG-USD.SW': meta('USD', 'Constellation Energy Corporation', 'Constellation Energy Corp', 'EQUITY', 'SIX Swiss'),
  NBIS: meta('USD', 'Nebius, Inc.', 'Nebius, Inc.', 'EQUITY', 'NASDAQ'),
  JNJ: meta('USD', 'Johnson & Johnson', 'Johnson & Johnson', 'EQUITY', 'NASDAQ'),
  GOOGL: meta('USD', 'Alphabet Inc.', 'Alphabet Inc.', 'EQUITY', 'NASDAQ'),
  GOOG: meta('USD', 'Alphabet Inc.', 'Alphabet Inc.', 'EQUITY', 'NASDAQ'),
  'NSIS-B.CO': meta('DKK', 'Novozymes A/S', 'Novozymes A/S', 'EQUITY', 'Copenhagen'), // Yahoo still uses the old name of Novonesis
  'IMAE.AS': meta('EUR', 'iShares Core MSCI Europe UCITS ETF EUR (Acc)', 'iShares Core MSCI Europe UCITS ETF', 'ETF', 'Amsterdam'),
  'NSG.CO': meta('DKK', 'Nordic Shipping Group A/S', 'Nordic Shipping Group A/S', 'EQUITY', 'Copenhagen'),
}

const hit = (symbol) => ({ symbol, quoteType: META[symbol]?.instrumentType ?? 'EQUITY', longname: META[symbol]?.longName, shortname: META[symbol]?.shortName })

/** Search phrase (lower case, as the app sends it) -> symbols, in Yahoo's order. */
export const SEARCH = {
  'ishares core s&p 500 ucits etf': ['SXR8.DE', 'CSPX.L', 'CSSPX.MI'],
  'ishares core s&p 500': ['IVV'],
  maersk: ['MAERSK-B.CO', 'MAERSK-A.CO', 'AMKBY'],
  'brightwater indeks - alle markeder a5': ['BWIAM.ST'],
  'brightwater indeks - alle markeder': ['BWIAM.CO', '0P0000BWX5.CO', 'BWIAM.ST'],
  nokia: ['NOK', 'NOKIA.HE'],
  'arista networks c': [],
  'arista networks': ['ANET'],
  'constellation energy a': ['CEG-USD.SW'], // the exact file name ranks the Swiss line first...
  'constellation energy': ['CEG', 'CEG-USD.SW'], // ...the bare name finds the home listing
  nebius: ['NBIS'],
  alphabet: ['GOOGL', 'GOOG'],
  'alphabet c': ['GOOGL', 'GOOG'],
  'ishares core msci europe ucits etf': ['IMAE.AS'],
}

/** A fetch() look-alike. `fixtureMeta` / `fixtureSearch` can be extended per test. */
export function fakeYahoo({ metas = META, searches = SEARCH } = {}) {
  const calls = { search: [], chart: [] }
  const fetchImpl = async (url) => {
    const u = String(url)
    if (u.includes('/v1/finance/search')) {
      const q = decodeURIComponent(u.match(/q=([^&]+)/)[1])
      calls.search.push(q)
      return new Response(JSON.stringify({ quotes: (searches[q] ?? []).map(hit) }))
    }
    const t = decodeURIComponent(u.match(/chart\/([^?]+)/)[1])
    calls.chart.push(t)
    return metas[t] ? new Response(JSON.stringify({ chart: { result: [{ meta: metas[t] }] } })) : new Response('', { status: 404 })
  }
  return Object.assign(fetchImpl, { calls })
}
