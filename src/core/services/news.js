import { platform } from '../../platform/index.js'
import { NEWS_SOURCES } from '../config/newsSources.js'

// Headlines from public RSS feeds via the /api/news/<id> proxy. Titles are external content:
// they are only ever rendered as plain text, and links are restricted to http(s).

const MAX_ITEMS = 60

const safeUrl = (u) => {
  try {
    const url = new URL(u)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

function parseRss(xml, source, Parser = globalThis.DOMParser) {
  const doc = new Parser().parseFromString(xml, 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error(`${source.name}: invalid feed`)
  return [...doc.getElementsByTagName('item')]
    .map((item) => {
      const text = (tag) => item.getElementsByTagName(tag)[0]?.textContent?.trim() ?? ''
      return { title: text('title'), url: safeUrl(text('link')), t: Date.parse(text('pubDate')) || null, source: source.name }
    })
    .filter((n) => n.title && n.url)
}

/** Dedupes near-identical headlines across feeds, newest first. Undated items sort last. */
export function mergeNews(lists, limit = MAX_ITEMS) {
  const seen = new Set()
  return lists
    .flat()
    .sort((a, b) => (b.t ?? 0) - (a.t ?? 0))
    .filter((n) => {
      const key = n.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, limit)
}

export async function fetchNews(sourceIds, signal) {
  const sources = NEWS_SOURCES.filter((s) => sourceIds.includes(s.id))
  const results = await Promise.allSettled(
    sources.map(async (s) => {
      const res = await platform.http.fetch(platform.http.newsUrl(s.id), { signal })
      if (!res.ok) throw new Error(`${s.name}: HTTP ${res.status}`)
      return parseRss(await res.text(), s)
    }),
  )
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value)
  const failed = results.filter((r) => r.status === 'rejected').map((r) => r.reason.message)
  if (sources.length && !ok.length) throw new Error(failed[0] ?? 'News feeds unreachable')
  return { items: mergeNews(ok), failed }
}
