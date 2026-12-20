import { AlertTriangle, ExternalLink, Newspaper } from 'lucide-react'
import { platform } from '../../platform/index.js'
import { useMarketData } from '../context/MarketDataContext.jsx'
import Panel, { EmptyState } from '../components/ui/Panel.jsx'

function timeAgo(t, now = Date.now()) {
  if (!t) return ''
  const m = Math.max(0, Math.round((now - t) / 60_000))
  if (m < 1) return 'now'
  if (m < 60) return `${m}m`
  if (m < 1440) return `${Math.floor(m / 60)}h`
  return `${Math.floor(m / 1440)}d`
}

export default function Zone7News({ className }) {
  const { news } = useMarketData()
  const items = news.data?.items ?? []
  const failed = news.data?.failed ?? []

  return (
    <Panel title="World news" icon={Newspaper} zone={7} className={className} actions={news.status === 'ready' && <span className="orb-blink text-[10px] tracking-widest text-gain">● LIVE</span>}>
      {news.status === 'loading' && <EmptyState icon={Newspaper}>Loading headlines...</EmptyState>}
      {news.status === 'error' && (
        <EmptyState icon={AlertTriangle} title="News unavailable">
          {news.error}. The feeds are proxied by the dev server, so run JARVIS with npm run dev.
        </EmptyState>
      )}
      {items.length > 0 && (
        <ul className="scroll-thin flex-1 divide-y divide-arc/10 overflow-y-auto">
          {items.map((n) => (
            <li key={n.url}>
              <a
                href={n.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => {
                  if (platform.isDesktop) {
                    e.preventDefault()
                    platform.openExternal(n.url)
                  }
                }}
                className="group block px-3 py-2 hover:bg-arc/5"
              >
                <p className="text-xs leading-snug text-ink group-hover:text-arc">
                  {n.title} <ExternalLink size={10} className="ml-0.5 inline opacity-0 group-hover:opacity-70" aria-hidden />
                </p>
                <p className="mt-0.5 text-[10px] uppercase tracking-widest text-ink-dim">
                  {n.source}
                  {n.t && <span> · {timeAgo(n.t)}</span>}
                </p>
              </a>
            </li>
          ))}
        </ul>
      )}
      {(news.status === 'stale' || failed.length > 0) && (
        <p className="border-t border-arc/10 px-3 py-1 text-[10px] text-warn">{news.status === 'stale' ? 'Refresh failed - showing last headlines. ' : ''}{failed.length > 0 && `${failed.length} source(s) unavailable.`}</p>
      )}
    </Panel>
  )
}
