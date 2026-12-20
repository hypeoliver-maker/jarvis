// Macro & market-crash alerts. Two independent detectors feed one list:
//
//   1. Headlines - real news items (the same RSS feeds as the news panel) are matched against a curated rule set.
//   2. Market shocks - live prices: a big index drop, a VIX spike, an outsized commodity move.
//
// Pure functions of their inputs (news, quotes, `now`): no network, no storage, no clock reads - so they are easy to test and to tune.
// This is a heuristic filter over public headlines, NOT a signal service: it can miss events and it can misread a headline.
//
// THE POLICY (deliberately strict - the strip should be silent on almost every day):
//   CRITICAL is for events that change the world in a day, and only for things that HAVE HAPPENED:
//     - an actual invasion / declaration of war / takeover involving the major powers and key regions (China-Taiwan, US-Iran,
//       Russia-Kyiv/NATO ...), or a nuclear weapon used;
//     - a global chokepoint (Hormuz, Suez, Panama, Taiwan Strait, Malacca, Bab el-Mandeb) actually closed or blocked;
//     - an extreme market crash (the headline names >= 5 %, >= 2,000 Dow points, a "worst day since", circuit breakers ...);
//     - a systemic financial event (a "Lehman moment", bank runs, a US default).
//   Threats, warnings, fears, hypotheticals, drills and talks about any of those are capped at HIGH.
//   HIGH is everything else that matters to a portfolio: sharp market selloffs, energy and supply shocks, military action between
//   major actors, sanctions ... Geopolitical rules only fire when a major actor is actually named in the headline, so a local
//   incident somewhere else is ignored completely.
//   IGNORED at every level: retrospectives (arrests, trials, sentencing, anniversaries, "years after"), stories about an event from
//   a past year, questions, explainers, opinion.

const SEVERITY = { critical: 3, high: 2, watch: 1 }
export const SEVERITY_LABEL = { critical: 'CRITICAL', high: 'HIGH', watch: 'WATCH' }
export const CATEGORY_LABEL = { market: 'Market shock', systemic: 'Financial stress', route: 'Trade route', supply: 'Supply chain', energy: 'Energy', geo: 'Geopolitical', macro: 'Macro' }

const HOUR = 3_600_000
const HEADLINE_WINDOW_MS = 8 * HOUR // an older headline is history, not a warning
export const SHOCK_WINDOW_MS = 72 * HOUR // ...a market reading up to 3 days old still describes the latest session (weekends)
const MAX_ALERTS = 12

// "The market as a whole" - deliberately NOT a single company's shares or stock.
const MARKET = String.raw`stocks|markets?|wall street|equities|dow|s&p(?: 500)?|nasdaq|(?:global|world|european|asian|us|u\.s\.) (?:shares|stocks|equities)|bourses?`

// The actors and places whose military or political moves can move the whole world. A geopolitical rule needs one of these in the headline.
const ACTOR_NAMES = String.raw`united states|u\.s\.a?|usa|us|america(?:n|ns)?|washington|pentagon|white house|china|chinese|beijing|xi jinping|taiwan(?:ese)?|taipei|russia(?:n|ns)?|putin|moscow|kremlin|ukrain(?:e|ian|ians)|kyiv|kiev|iran(?:ian|ians)?|tehran|israel(?:i|is)?|north korea(?:n)?|pyongyang|south korea(?:n)?|seoul|nato|saudi(?: arabia)?|india(?:n)?|pakistan(?:i)?|japan(?:ese)?|tokyo|poland|polish|estonia|latvia|lithuania|baltic states?|middle east|persian gulf|european union|eu|europe(?:an)?`
const ACTOR = String.raw`(?<![a-z0-9])(?:${ACTOR_NAMES})(?![a-z0-9])`
const CAPITAL = 'kyiv|kiev|taipei|tehran|moscow|beijing|washington|seoul|tokyo|jerusalem|tel aviv|riyadh|warsaw|vilnius|riga|tallinn'

const CHOKEPOINTS = 'strait of hormuz|hormuz|suez canal|suez|panama canal|red sea|bab[- ]el[- ]mandeb|taiwan strait|bosphorus|strait of malacca|malacca|black sea'
const STOP = 'clos(?:e|es|ed|ing|ure)|block(?:s|ed|ade|ing)?|shut(?:s|down|ting)?|halt(?:s|ed)?|suspend(?:s|ed)?|sever(?:ed|s)'
const DISRUPT = 'attack(?:s|ed)?|disrupt(?:s|ed|ion|ions)?|divert(?:s|ed)?|re-?rout(?:e|es|ed|ing)|threat(?:s|en|ens|ened)?|mine[sd]?|seiz(?:e|es|ed|ure)'

/** A headline that names a major actor AND one of these events (military action, coups, sanctions ...). */
const withActor = (events) => new RegExp(String.raw`^(?=.*${ACTOR}).*\b(?:${events})\b`)

// [pattern, severity, category]. First match with the highest severity wins. Patterns run on the lower-cased title.
// Critical results are then checked again in classifyHeadline (extreme-market test, "threat / fear / could" downgrade).
const RULES = [
  // --- market crashes ---
  [new RegExp(String.raw`\b(?:${MARKET})\b.{0,40}\b(?:crash(?:es|ed)?|plunge[sd]?|plummet(?:s|ed)?|free-?fall|meltdown|bloodbath|collapse[sd]?|capitulat\w+)\b`), 'critical', 'market'],
  [new RegExp(String.raw`\b(?:crash(?:es|ed)?|plunge[sd]?|plummet(?:s|ed)?|meltdown|bloodbath)\b.{0,40}\b(?:${MARKET})\b`), 'critical', 'market'],
  [/\b(?:circuit[- ]breakers?|trading (?:halt|halted|suspended)|flash crash|black (?:monday|tuesday|wednesday|thursday|friday)|market panic|panic selling)\b/, 'critical', 'market'],
  [new RegExp(String.raw`\b(?:${MARKET})\b.{0,40}\b(?:tumble[sd]?|tank(?:s|ed)?|slump(?:s|ed)?|rout|sell-?off|sinks?|sank|slide[sd]?|skid(?:s|ded)?)\b`), 'high', 'market'],
  // --- systemic financial stress ---
  [/\b(?:lehman moment|financial contagion|global financial crisis|bank runs?|(?:us|u\.s\.|american) (?:government )?(?:debt )?default)\b/, 'critical', 'systemic'],
  [/\b(?:bank collapse|bank failure|banks? (?:fail|collapse|freeze)|liquidity crisis|credit crunch|sovereign default|defaults? on (?:its )?(?:sovereign )?debt|debt default)\b/, 'high', 'systemic'],
  [/\b(?:emergency (?:rate )?(?:cut|hike|meeting)|(?:us|u\.s\.|sovereign) credit rating (?:cut|downgrade\w*)|downgrades? (?:the )?(?:us|u\.s\.|sovereign)|bankruptcy filing|files? for bankruptcy|debt crisis|bond (?:rout|market turmoil|yields? (?:spike|surge|soar)))\b/, 'high', 'systemic'],
  // --- closed / attacked trade routes ---
  [new RegExp(String.raw`\b(?:${CHOKEPOINTS})\b.{0,60}\b(?:${STOP})\b`), 'critical', 'route'],
  [new RegExp(String.raw`\b(?:${STOP})\b.{0,60}\b(?:${CHOKEPOINTS})\b`), 'critical', 'route'],
  [new RegExp(String.raw`\b(?:${CHOKEPOINTS})\b.{0,60}\b(?:${DISRUPT})\b`), 'high', 'route'],
  [new RegExp(String.raw`\b(?:${DISRUPT})\b.{0,60}\b(?:${CHOKEPOINTS}|shipping|tankers?|vessels?|cargo ships?)\b`), 'high', 'route'],
  // --- supply chain ---
  [/\bsupply[- ]chains?\b.{0,40}\b(?:disrupt\w*|shock|crisis|crunch|breakdown|collapse|paralys\w+)\b/, 'high', 'supply'],
  [/\b(?:ports?|terminals?|shipping|freight|logistics)\b.{0,40}\b(?:clos(?:e|ed|ure)|shut(?:down)?|strike|blockade|gridlock|halt(?:s|ed)?)\b/, 'high', 'supply'],
  [/\b(?:export bans?|export controls?|embargo|blockade|trade war|chip shortage|semiconductor shortage|rare[- ]earths? (?:ban|curbs?|restrictions?))\b/, 'high', 'supply'],
  [/\btariffs?\b.{0,40}\b(?:slapped|imposed|hiked?|surge[sd]?|announced|retaliat\w+)\b/, 'high', 'supply'],
  // --- energy ---
  [/\b(?:oil|crude|brent|wti|natural gas|lng|opec\+?)\b.{0,40}\b(?:surge[sd]?|spike[sd]?|soar(?:s|ed)?|jump(?:s|ed)?|skyrocket\w*|plunge[sd]?|plummet\w*|slump(?:s|ed)?|embargo|output cuts?|production cuts?|disrupt\w*)\b/, 'high', 'energy'],
  [/\b(?:pipeline|refinery|oil field|oilfield|gas field|lng terminal|power grid)\b.{0,40}\b(?:explos\w+|attack(?:s|ed)?|fire|halt(?:s|ed)?|shut(?:s|down)?|outage|sabotage)\b/, 'high', 'energy'],
  // --- geopolitics, CRITICAL: a war-scale event that has happened, naming the major actors ---
  // "China invades Taiwan", "Invasion of Taiwan begins", "US declares war on Iran"
  [new RegExp(String.raw`\b(?:invad(?:e|es|ed|ing)|invasion of|declares? war (?:on|against)|declaration of war (?:on|against))\b.{0,40}${ACTOR}`), 'critical', 'geo'],
  // "Russia declares war", "Russia launches full-scale invasion"
  [new RegExp(String.raw`${ACTOR}.{0,50}\b(?:invad(?:e|es|ed|ing)|declares? war|declared war|launch(?:es|ed)? (?:a |an )?(?:full[- ]scale |large[- ]scale )?invasion)\b`), 'critical', 'geo'],
  // "Putin takes over Kyiv", "China annexes Taiwan"
  [new RegExp(String.raw`${ACTOR}.{0,50}\b(?:takes? over|took over|takes? control of|conquer\w*|annex\w*|overrun|occup(?:ies|ied|ying))\b.{0,40}${ACTOR}`), 'critical', 'geo'],
  // "Russian forces capture Kyiv", "Kyiv falls"
  [new RegExp(String.raw`\b(?:captur\w+|seiz\w+|storm\w*|enter(?:s|ed)?|overrun)\b.{0,15}\b(?:${CAPITAL})\b|\b(?:${CAPITAL})\b.{0,15}\bfall(?:s|en)?\b`), 'critical', 'geo'],
  // an invasion ordered, started or imminent: "Beijing orders invasion", "Invasion underway", "Attack on Taiwan imminent" (needs a major actor)
  [withActor(String.raw`(?:orders?|ordered|begins?|began|launch(?:es|ed)?) (?:an? |the )?(?:full[- ]scale )?invasion|invasion (?:underway|begins|launched)|(?:invasion|attack|assault)\b.{0,25}\bimminent`), 'critical', 'geo'],
  // a nuclear weapon used (a nuclear *test*, *threat* or *alert* is HIGH, below)
  [/\bnuclear (?:attack|strike|war|detonation|blast|explosion|bomb)\b|\bnukes?\b|\bnuclear weapons? (?:used|detonated|launched|fired)\b/, 'critical', 'geo'],
  // --- geopolitics, HIGH: military / political action that names a major actor (anything else is a local story and is ignored) ---
  [withActor(String.raw`state of emergency|martial law|coup(?: attempt| d'etat| underway)?|assassinat\w+|terror(?:ist)? attack|military (?:strike|escalation|buildup|mobili[sz]ation)|air ?strikes?|troops? (?:deployed|mass\w*)|missile (?:strike|attack)s?|sanctions? (?:imposed|on|against)|evacuat\w+ (?:embassy|citizens)|nuclear (?:test|threat|escalation|alert)|prepar(?:e|es|ing|ed) (?:for )?(?:an? )?(?:war|invasion|attack|offensive)|mobili[sz](?:e|es|ing|ed) (?:for )?(?:war|invasion)|imminent (?:war|strike)`), 'high', 'geo'],
  // one major actor striking / bombing / attacking another ("US strikes Iran nuclear sites"); "strikes deal with" and "hits US with tariffs" do not match
  [new RegExp(String.raw`${ACTOR}.{0,30}\b(?:strikes?|bombs?|bombed|attacks?|attacked|shell(?:s|ed))\s+(?:on |at |against )?${ACTOR}`), 'high', 'geo'],
  // --- macro ---
  [/\b(?:recession (?:fears?|warning|risk|declared|looms?)|stagflation|inflation (?:surge[sd]?|soar(?:s|ed)?|spike[sd]?|jumps?)|unemployment (?:surge[sd]?|spike[sd]?|jumps?)|(?:rate|rates) (?:hike|hikes|cut|cuts) (?:surprise|shock))\b/, 'high', 'macro'],
  [/\b(?:recession|inflation|stagflation)\b.{0,30}\b(?:fears?|worr\w+|warn\w+)\b/, 'watch', 'macro'],
]

// Titles that only look alarming: questions and speculation, explainers, listicles, opinion. They are dropped, whatever the severity.
const NOISE = /\?\s*$|^\s*(?:how to|why you|what to|should you|is it|are we|will|could|can)\b|\b(?:explainer|opinion|analysis:|podcast|quiz|your money|tips|best ways|things to know)\b/

// Looking back, not breaking news: arrests, trials, sentencing, anniversaries, "X years after ...". Dropped at every severity.
const RETROSPECTIVE = /\b(?:arrest(?:s|ed)?|charged|indict\w*|convict\w*|sentenc\w*|on trial|trial|jailed|imprison\w*|extradit\w*|pleads?|verdict|testif\w+|anniversary|years? (?:after|since|on|later|ago)|commemorat\w+|memorial|documentary|retrospective|in connection with|remembered|remembers|looks? back)\b/
// ...and a past year in the headline means it is about an old event - unless the year only sizes a record ("worst day since 2020").
const COMPARATIVE = /\b(?:since|worst|biggest|largest|highest|lowest|record|deepest|steepest|worse than|not seen)\b/

// A crash only counts as CRITICAL when the headline shows it is extreme: >= 5 %, >= 2,000 points, a historic comparison, circuit breakers ...
const EXTREME_MARKET = /(?:\b(?:[5-9]|[1-9]\d)(?:\.\d+)?\s?(?:%|percent)|\b(?:\d{2},\d{3}|[2-9],\d{3}) points?|\b(?:worst|biggest|largest|steepest|deepest)\b.{0,30}\bsince\b|\btrillion\b|\bcircuit[- ]breakers?\b|\btrading (?:halt|halted|suspended)\b|\bflash crash\b|\bblack (?:monday|tuesday|wednesday|thursday|friday)\b|\bmarket panic\b|\bpanic selling\b|\bfree-?fall\b|\bmeltdown\b|\bbloodbath\b)/

// Threats, warnings, fears, hypotheticals, drills and talks describe something that has NOT happened: at most HIGH.
const HEDGE = /\b(?:threat(?:s|en|ens|ened|ening)?|warn(?:s|ed|ing)?|vows?|fears?|fearing|could|might|would|risk of|plans? to|planning|prepar(?:e|es|ed|ing)|consider(?:s|ed|ing)?|ultimatum|denies|rules? out|hypothetical|scenario|simulat\w+|drills?|war ?games?|exercises?|talks?|negotiat\w+|ceasefire|peace|deal|worries|worry|speculat\w+|rumou?rs?|reportedly)\b/

const hash = (s) => {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}
const normTitle = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
const dayKey = (t) => new Date(t).toISOString().slice(0, 10)

/** True if the headline mentions a year before `year` (it is about an old event), unless that year only sizes a record. */
const aboutThePast = (text, year) => year != null && !COMPARATIVE.test(text) && (text.match(/\b(?:19|20)\d\d\b/g) ?? []).some((y) => Number(y) < year)

/**
 * @param {string} title
 * @param {number} [year]  the current year; lets a headline about an event from an earlier year be dropped
 * @returns {{ severity: 'critical'|'high'|'watch', category: string } | null}
 */
export function classifyHeadline(title, year = null) {
  const text = String(title ?? '').toLowerCase()
  if (!text || text.length < 12) return null
  if (NOISE.test(text) || RETROSPECTIVE.test(text) || aboutThePast(text, year)) return null
  let best = null
  for (const [re, severity, category] of RULES) {
    if (re.test(text) && (!best || SEVERITY[severity] > SEVERITY[best.severity])) best = { severity, category }
  }
  if (best?.severity === 'critical') {
    const soften = best.category === 'market' ? !EXTREME_MARKET.test(text) : HEDGE.test(text)
    if (soften) best = { ...best, severity: 'high' }
  }
  return best
}

/** Headline alerts from news items { title, url, source, t }. Undated or older-than-window items are ignored. */
export function headlineAlerts(items, now) {
  const year = new Date(now).getUTCFullYear()
  const out = []
  for (const n of items ?? []) {
    if (!n?.t || now - n.t > HEADLINE_WINDOW_MS || n.t > now + HOUR) continue
    const c = classifyHeadline(n.title, year)
    if (c) out.push({ id: `news:${hash(normTitle(n.title))}`, kind: 'news', ...c, title: n.title, detail: n.source, source: n.source, url: n.url, t: n.t })
  }
  return out
}

const pct = (r) => `${r > 0 ? '+' : '−'}${Math.abs(r * 100).toFixed(1)}%`
const fresh = (asOf, now) => Number.isFinite(asOf) && now - asOf <= SHOCK_WINDOW_MS

// Move thresholds [high, critical] as absolute day changes. HIGH is a sharp move; CRITICAL is a once-in-years one.
const INDEX_DROP = [0.02, 0.05]
const VIX_LEVEL = [30, 45]
const VIX_JUMP = [0.3, 0.8]
const COMMODITY_MOVE = { wti: [0.05, 0.12], brent: [0.05, 0.12], natgas: [0.08, 0.2], gold: [0.03, 0.07], silver: [0.05, 0.12], copper: [0.04, 0.1] }
const OTHER_COMMODITY_MOVE = [0.06, 0.15]

const level = (v, [high, critical]) => (v >= critical ? 'critical' : v >= high ? 'high' : null)

/**
 * Shock alerts from live readings. `sentinels` = [{ symbol, name, kind: 'index'|'vol', price, changePct, asOf }],
 * `commodities` = [{ id, name, short, price, changePct, asOf }]. The id carries the day and level, so an escalation re-alerts.
 */
export function marketShockAlerts({ sentinels = [], commodities = [] }, now) {
  const out = []
  const push = (id, severity, category, title, detail, asOf) => out.push({ id: `shock:${id}:${dayKey(asOf)}:${severity}`, kind: 'shock', severity, category, title, detail, source: 'Live prices', url: null, t: asOf })

  for (const s of sentinels) {
    if (!fresh(s.asOf, now)) continue
    if (s.kind === 'index') {
      const sev = level(-s.changePct, INDEX_DROP)
      if (sev) push(s.symbol, sev, 'market', `${s.name} ${pct(s.changePct)} on the day`, sev === 'critical' ? 'A severe one-day drop' : 'A sharp one-day drop', s.asOf)
    } else if (s.kind === 'vol') {
      const sev = [level(s.price, VIX_LEVEL), level(s.changePct, VIX_JUMP)].sort((a, b) => (SEVERITY[b] ?? 0) - (SEVERITY[a] ?? 0))[0]
      if (sev) push(s.symbol, sev, 'market', `VIX at ${s.price.toFixed(1)} (${pct(s.changePct)})`, 'Volatility spike: markets are pricing in stress', s.asOf)
    }
  }
  for (const c of commodities) {
    if (!fresh(c.asOf, now)) continue
    const sev = level(Math.abs(c.changePct), COMMODITY_MOVE[c.id] ?? OTHER_COMMODITY_MOVE)
    if (sev) push(c.id, sev, /^(wti|brent|natgas)$/.test(c.id) ? 'energy' : 'market', `${c.name ?? c.short} ${pct(c.changePct)} on the day`, `Now ${c.price.toFixed(2)} USD`, c.asOf)
  }
  return out
}

/**
 * Everything at or above `minSeverity`, most severe first (then newest), near-duplicate headlines merged, capped.
 * @param {{ news?: object[], sentinels?: object[], commodities?: object[] }} input
 */
export function buildAlerts({ news, sentinels, commodities }, now, minSeverity = 'critical') {
  const floor = SEVERITY[minSeverity] ?? SEVERITY.critical
  const seen = new Set()
  return [...headlineAlerts(news, now), ...marketShockAlerts({ sentinels, commodities }, now)]
    .filter((a) => SEVERITY[a.severity] >= floor)
    .sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity] || b.t - a.t)
    .filter((a) => {
      const key = a.kind === 'news' ? normTitle(a.title) : a.id
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, MAX_ALERTS)
}

/** 'clear' | 'watch' | 'alert' - the state of the whole strip. */
export const alertLevel = (alerts) => (alerts.some((a) => a.severity === 'critical') ? 'alert' : alerts.length ? 'watch' : 'clear')
