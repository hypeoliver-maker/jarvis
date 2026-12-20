import { describe, expect, it } from 'vitest'
import { alertLevel, buildAlerts, classifyHeadline, headlineAlerts, marketShockAlerts, SHOCK_WINDOW_MS } from './alerts.js'

const NOW = Date.parse('2026-09-21T12:00:00Z')
const YEAR = 2026
const H = 3_600_000
const news = (title, ageH = 1, extra = {}) => ({ title, url: 'https://example.com/a', source: 'Wire', t: NOW - ageH * H, ...extra })
const classify = (title) => classifyHeadline(title, YEAR)

describe('CRITICAL: only world-scale events that have happened', () => {
  it.each([
    // the invasion / takeover class
    ['China invades Taiwan', 'geo'],
    ['US invades Iran', 'geo'],
    ['Putin takes over Kyiv', 'geo'],
    ['Invasion of Taiwan begins as Chinese troops land', 'geo'],
    ['Russia declares war on NATO', 'geo'],
    ['Russia declares war, forces cross the border', 'geo'],
    ['Russian forces capture Kyiv after overnight assault', 'geo'],
    ['Kyiv falls to Russian forces', 'geo'],
    ['China annexes Taiwan as fleet blockades the island', 'geo'],
    ['Beijing orders invasion of Taiwan, ships cross the strait', 'geo'],
    ['US intelligence: attack on Taiwan imminent, China mobilizes', 'geo'], // an imminent event of that size is the threat that counts
    ['Nuclear strike hits Tehran', 'geo'],
    // a global chokepoint actually closed
    ['Strait of Hormuz closed to all tanker traffic', 'route'],
    ['Suez Canal blocked after container ship runs aground', 'route'],
    ['Panama Canal suspends transits amid drought', 'route'],
    // an extreme market crash
    ['Wall Street crashes 6% as selloff deepens', 'market'],
    ['Dow plunges 2,500 points in a bloodbath', 'market'],
    ['Global stocks plunge as Wall Street suffers worst day since 2020', 'market'],
    ['NYSE triggers circuit breaker as panic selling spreads', 'market'],
    // a systemic financial event
    ['Lehman moment: global bank runs spread across Europe', 'systemic'],
  ])('%s', (title, category) => {
    expect(classify(title)).toEqual({ severity: 'critical', category })
  })
})

describe('threats, fears and hypotheticals are capped at HIGH - they have not happened', () => {
  it.each([
    ['Iran threatens to close the Strait of Hormuz', 'route'],
    ['China threatens to invade Taiwan', 'geo'],
    ['Putin warns of nuclear war', 'geo'],
    ['Russia says it is preparing for war with NATO', 'geo'],
    ['China mobilizes for war as Taiwan braces', 'geo'],
    ['Bank run fears grow as regional lender collapses', 'systemic'],
  ])('%s', (title, category) => {
    expect(classify(title)).toEqual({ severity: 'high', category })
  })

  it('a crash without a stated size is HIGH, with one it is CRITICAL', () => {
    expect(classify('Stocks plunge as Wall Street crashes')).toMatchObject({ severity: 'high' })
    expect(classify('Dow crashes 1,200 points in afternoon selloff')).toMatchObject({ severity: 'high' })
    expect(classify('Stocks plunge 4% as Wall Street crashes')).toMatchObject({ severity: 'high' })
    expect(classify('Stocks plunge 5% as Wall Street crashes')).toMatchObject({ severity: 'critical' })
  })
})

describe('HIGH: matters to a portfolio, but not world-changing', () => {
  it.each([
    ['Sell-off deepens: Nasdaq tumbles 4% on chip fears', 'market'],
    ['Fed announces emergency rate cut after market turmoil', 'systemic'],
    ['Houthi attack forces tankers to reroute away from Red Sea', 'route'],
    ['Supply chain disruption hits automakers as key port shuts', 'supply'],
    ['Major port strike halts container shipping on the West Coast', 'supply'],
    ['China announces export controls on rare earths', 'supply'],
    ['Oil prices spike as OPEC+ announces surprise output cuts', 'energy'],
    ['Pipeline explosion halts gas supply to Europe', 'energy'],
    ['Recession fears mount as inflation surges to 9%', 'macro'],
    // military action that names a major actor
    ['US strikes Iran nuclear sites, Tehran vows response', 'geo'],
    ['Iran attacks Israel with missiles and drones', 'geo'],
    ['Russian missile attack on Kyiv kills five', 'geo'],
    ['Military coup attempt underway in Saudi Arabia', 'geo'],
  ])('%s', (title, category) => {
    expect(classify(title)).toEqual({ severity: 'high', category })
  })
})

describe('IGNORED completely: small, old, local or retrospective stories', () => {
  it('the Haiti 2021 story that used to flash CRITICAL', () => {
    expect(classify('More than a dozen arrested in connection with 2021 assassination of Haitian president')).toBeNull()
  })

  it.each([
    // retrospectives: arrests, trials, sentences, anniversaries
    'Former president jailed for 2019 coup attempt',
    'Coup plot trial opens in Brazil',
    'Man charged over assassination plot',
    'Five years after the invasion of Afghanistan, families still wait',
    'Anniversary of the 1991 Soviet coup marked in Moscow',
    // an old event, told again
    'The 2003 invasion of Iraq: what we learned',
    'Documentary revisits the 2014 annexation of Crimea',
    // local stories: nobody on the list of major actors is involved
    'Terror attack in Germany kills two',
    'Military coup attempt underway in key oil producer',
    'Rebels seize a town in central Africa',
    'State of emergency declared after floods in Bangladesh',
    // drills and talks are not events
    'Russia holds drills near the Baltic states',
    // not the whole market / not alarming
    'Tesla shares tumble 8% after delivery miss',
    'Apple unveils new iPhone with faster chip',
    'Stocks close higher as tech rebounds',
    'Oil steady as traders weigh demand outlook',
    'Company shares slide 2% after earnings miss',
    'New bank branch opens downtown',
    'Local team wins the championship',
    'Suez Canal celebrates 157th anniversary',
    // "nuclear" and "strike" in unrelated stories
    'Alphabet Google bets on Finland cold weather and nuclear power',
    'US strikes deal with China on chip exports',
    'China hits US with new tariffs on electric vehicles',
    'Coach orders invasion of the penalty area', // "invasion" with no major actor
  ])('%s', (title) => {
    expect(classify(title)).toBeNull()
  })

  it('questions, explainers and opinion are dropped at every severity', () => {
    for (const title of ['How to protect your portfolio in a market crash', 'Is a stock market crash coming?', 'Will the market crash? What to know', 'Opinion: why the supply chain is fine', 'Quiz: which city has the busiest port', 'Could Wall Street crash next week?', 'Will Suez Canal closure hit oil?', 'Could China invade Taiwan by 2027?']) {
      expect(classify(title)).toBeNull()
    }
  })

  it('a past year sizes a record without making the story old, and a current or future year never counts', () => {
    expect(classify('Wall Street crashes 7%, worst day since 2020')).toMatchObject({ severity: 'critical' })
    expect(classify('China invades Taiwan ahead of 2027 deadline')).toMatchObject({ severity: 'critical' })
    expect(classify('Russia declares war on NATO in 2026')).toMatchObject({ severity: 'critical' })
    expect(classify('China invades Taiwan, echoing the 1950 takeover of Tibet')).toBeNull() // an old year, no record wording: history
  })

  it('"the market" means the whole market: a single company\'s shares sliding is not a market alert, a regional index selloff is', () => {
    expect(classify('Tesla shares tumble 8% after delivery miss')).toBeNull()
    expect(classify('European shares tumble as banks lead selloff')).toMatchObject({ category: 'market' })
  })

  it('without a year, retrospectives are still ignored (the year only adds the "old event" test)', () => {
    expect(classifyHeadline('More than a dozen arrested in connection with the assassination of Haitian president')).toBeNull()
    expect(classifyHeadline('China invades Taiwan')).toMatchObject({ severity: 'critical' })
  })
})

describe('headlineAlerts', () => {
  it('ignores headlines older than the window, undated ones and ones from the future', () => {
    const items = [news('Stocks plunge 6% as Wall Street crashes', 1), news('Stocks plunge 6% as Wall Street crashes again', 20), { ...news('Stocks plunge 6% as markets crash'), t: null }, news('Wall Street crashes 6%', -5)]
    const out = headlineAlerts(items, NOW)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ kind: 'news', severity: 'critical', source: 'Wire', url: 'https://example.com/a' })
  })

  it('drops the Haiti story even when it is fresh, and keeps a real one', () => {
    const out = headlineAlerts([news('More than a dozen arrested in connection with 2021 assassination of Haitian president', 1, { source: 'Guardian World' }), news('China invades Taiwan', 1)], NOW)
    expect(out.map((a) => a.title)).toEqual(['China invades Taiwan'])
  })

  it('gives the same headline the same id (so a dismissal sticks across refreshes)', () => {
    const a = headlineAlerts([news('Stocks plunge 6% as Wall Street crashes')], NOW)[0].id
    const b = headlineAlerts([news('  STOCKS PLUNGE 6% as wall street crashes!! ', 3)], NOW)[0].id
    expect(a).toBe(b)
  })
})

describe('marketShockAlerts', () => {
  const index = (over) => ({ symbol: '^GSPC', name: 'S&P 500', kind: 'index', price: 5000, changePct: -0.06, asOf: NOW - H, ...over })

  it('flags index drops by size: 2% high, 5% critical, nothing for a rally or a small dip', () => {
    const sev = (changePct) => marketShockAlerts({ sentinels: [index({ changePct })] }, NOW)[0]?.severity
    expect(sev(-0.021)).toBe('high')
    expect(sev(-0.04)).toBe('high') // sharp, but no longer "critical"
    expect(sev(-0.05)).toBe('critical')
    expect(sev(-0.06)).toBe('critical')
    expect(sev(-0.01)).toBeUndefined()
    expect(sev(0.08)).toBeUndefined()
    expect(marketShockAlerts({ sentinels: [index()] }, NOW)[0].title).toBe('S&P 500 −6.0% on the day')
  })

  it('flags a VIX spike by level or by jump', () => {
    const vix = (over) => ({ symbol: '^VIX', name: 'VIX', kind: 'vol', price: 18, changePct: 0.02, asOf: NOW - H, ...over })
    const sev = (o) => marketShockAlerts({ sentinels: [vix(o)] }, NOW)[0]?.severity
    expect(sev({})).toBeUndefined()
    expect(sev({ price: 32 })).toBe('high')
    expect(sev({ price: 40 })).toBe('high')
    expect(sev({ price: 46 })).toBe('critical')
    expect(sev({ price: 22, changePct: 0.5 })).toBe('high')
    expect(sev({ price: 22, changePct: 0.9 })).toBe('critical')
  })

  it('flags big commodity moves in EITHER direction, with per-commodity thresholds', () => {
    const c = (id, changePct) => marketShockAlerts({ commodities: [{ id, name: id, price: 80, changePct, asOf: NOW - H }] }, NOW)[0]
    expect(c('wti', -0.06)).toMatchObject({ severity: 'high', category: 'energy' })
    expect(c('wti', 0.09).severity).toBe('high')
    expect(c('wti', 0.13).severity).toBe('critical')
    expect(c('gold', 0.035).severity).toBe('high')
    expect(c('gold', 0.02)).toBeUndefined()
    expect(c('wheat', 0.07).severity).toBe('high')
    expect(c('wheat', 0.16).severity).toBe('critical')
  })

  it('ignores stale readings (older than three days) and keeps the day + level in the id so an escalation alerts again', () => {
    expect(marketShockAlerts({ sentinels: [index({ asOf: NOW - SHOCK_WINDOW_MS - H })] }, NOW)).toEqual([])
    const high = marketShockAlerts({ sentinels: [index({ changePct: -0.025 })] }, NOW)[0].id
    const critical = marketShockAlerts({ sentinels: [index({ changePct: -0.06 })] }, NOW)[0].id
    expect(high).not.toBe(critical)
  })
})

describe('buildAlerts / alertLevel', () => {
  const input = {
    news: [news('Stocks plunge 6% as Wall Street crashes', 2), news('Oil prices spike as OPEC+ announces output cuts', 1), news('Recession worries linger, analysts warn', 1), news('Oil prices spike as OPEC+ announces output cuts!', 3)],
    sentinels: [{ symbol: '^VIX', name: 'VIX', kind: 'vol', price: 33, changePct: 0.1, asOf: NOW - H }],
    commodities: [],
  }

  it('sorts most severe first, then newest, and merges near-duplicate headlines', () => {
    const out = buildAlerts(input, NOW, 'high')
    expect(out.map((a) => a.severity)).toEqual(['critical', 'high', 'high'])
    expect(out.filter((a) => a.title.startsWith('Oil prices spike'))).toHaveLength(1)
    expect(out[0].category).toBe('market')
  })

  it('shows CRITICAL only by default', () => {
    expect(buildAlerts(input, NOW).map((a) => a.severity)).toEqual(['critical'])
  })

  it('respects the minimum severity', () => {
    expect(buildAlerts(input, NOW, 'critical').map((a) => a.severity)).toEqual(['critical'])
    expect(buildAlerts(input, NOW, 'watch').length).toBeGreaterThanOrEqual(4) // the "recession worries" watch item appears
    expect(buildAlerts({ news: [], sentinels: [], commodities: [] }, NOW)).toEqual([])
    expect(buildAlerts({}, NOW)).toEqual([])
  })

  it('a normal news day raises nothing, even at "everything"', () => {
    const quiet = { news: [news('More than a dozen arrested in connection with 2021 assassination of Haitian president'), news('Terror attack in Germany kills two'), news('Stocks close higher as tech rebounds')], sentinels: [], commodities: [] }
    expect(buildAlerts(quiet, NOW, 'watch')).toEqual([])
  })

  it('the strip is "alert" only when something is critical', () => {
    expect(alertLevel([])).toBe('clear')
    expect(alertLevel(buildAlerts(input, NOW, 'high'))).toBe('alert')
    expect(alertLevel(buildAlerts(input, NOW, 'high').slice(1))).toBe('watch')
    expect(alertLevel([{ severity: 'high' }])).toBe('watch')
  })
})
