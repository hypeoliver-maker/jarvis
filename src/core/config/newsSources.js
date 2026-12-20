// Public RSS feeds. The browser can't fetch these directly (no CORS), so vite.config.js proxies
// each one at /api/news/<id>; the same list drives the proxy and the news service.
export const NEWS_SOURCES = [
  { id: 'cnbctop', name: 'CNBC', host: 'https://www.cnbc.com', path: '/id/100003114/device/rss/rss.html' },
  { id: 'cnbcfin', name: 'CNBC Finance', host: 'https://www.cnbc.com', path: '/id/10000664/device/rss/rss.html' },
  { id: 'bbc', name: 'BBC Business', host: 'https://feeds.bbci.co.uk', path: '/news/business/rss.xml' },
  { id: 'mw', name: 'MarketWatch', host: 'https://feeds.content.dowjones.io', path: '/public/rss/mw_topstories' },
  { id: 'yahoo', name: 'Yahoo Finance', host: 'https://finance.yahoo.com', path: '/news/rssindex' },
  // World / geopolitics: also what the macro & crash alerts watch (a closed strait is not on a business feed first).
  { id: 'bbcworld', name: 'BBC World', host: 'https://feeds.bbci.co.uk', path: '/news/world/rss.xml' },
  { id: 'guardian', name: 'Guardian World', host: 'https://www.theguardian.com', path: '/world/rss' },
  { id: 'cnbcworld', name: 'CNBC World', host: 'https://www.cnbc.com', path: '/id/100727362/device/rss/rss.html' },
]
