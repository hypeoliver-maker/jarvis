// Exchange open/closed status from regular trading hours in each exchange's own timezone.
// Not modelled: public holidays, half-days, lunch breaks (Tokyo), pre/post-market.

export const EXCHANGES = [
  { id: 'nyse', name: 'NYSE / Nasdaq', tz: 'America/New_York', open: [9, 30], close: [16, 0] },
  { id: 'tsx', name: 'Toronto (TSX)', tz: 'America/Toronto', open: [9, 30], close: [16, 0] },
  { id: 'lse', name: 'London', tz: 'Europe/London', open: [8, 0], close: [16, 30] },
  { id: 'xetra', name: 'Xetra Frankfurt', tz: 'Europe/Berlin', open: [9, 0], close: [17, 30] },
  { id: 'euronext', name: 'Euronext Paris', tz: 'Europe/Paris', open: [9, 0], close: [17, 30] },
  { id: 'six', name: 'SIX Swiss', tz: 'Europe/Zurich', open: [9, 0], close: [17, 30] },
  { id: 'cph', name: 'Nasdaq Copenhagen', tz: 'Europe/Copenhagen', open: [9, 0], close: [17, 0] },
  { id: 'sto', name: 'Nasdaq Stockholm', tz: 'Europe/Stockholm', open: [9, 0], close: [17, 30] },
  { id: 'ose', name: 'Oslo Børs', tz: 'Europe/Oslo', open: [9, 0], close: [16, 20] },
  { id: 'tse', name: 'Tokyo', tz: 'Asia/Tokyo', open: [9, 0], close: [15, 30] },
  { id: 'hkex', name: 'Hong Kong', tz: 'Asia/Hong_Kong', open: [9, 30], close: [16, 0] },
  { id: 'asx', name: 'Sydney (ASX)', tz: 'Australia/Sydney', open: [10, 0], close: [16, 0] },
]

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

// Intl.DateTimeFormat construction is comparatively slow and this runs every second: build each timezone's formatter once.
const formatters = new Map()
const formatterFor = (tz) => {
  if (!formatters.has(tz)) formatters.set(tz, new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }))
  return formatters.get(tz)
}

function zonedClock(now, tz) {
  const parts = formatterFor(tz).formatToParts(now)
  const get = (type) => parts.find((p) => p.type === type).value
  const hh = Number(get('hour'))
  const mm = Number(get('minute'))
  return { weekday: WEEKDAYS[get('weekday')], minutes: hh * 60 + mm, label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}` }
}

/**
 * @param {Date} now
 * @param {string[]} [ids] exchange ids to include, in this order (default: all)
 * @returns {{id, name, open: boolean, minutesToChange: number, localTime: string}[]}
 */
export function marketStatus(now = new Date(), ids) {
  const list = ids ? ids.map((id) => EXCHANGES.find((e) => e.id === id)).filter(Boolean) : EXCHANGES
  return list.map((ex) => {
    const { weekday, minutes, label } = zonedClock(now, ex.tz)
    const openMin = ex.open[0] * 60 + ex.open[1]
    const closeMin = ex.close[0] * 60 + ex.close[1]
    const isWeekday = weekday >= 1 && weekday <= 5

    if (isWeekday && minutes >= openMin && minutes < closeMin) {
      return { id: ex.id, name: ex.name, open: true, minutesToChange: closeMin - minutes, localTime: label }
    }
    // Next open: today if still before the bell on a weekday, else the next weekday.
    for (let d = 0; d <= 7; d++) {
      const wd = (weekday + d) % 7
      if (wd >= 1 && wd <= 5 && (d > 0 || minutes < openMin)) {
        return { id: ex.id, name: ex.name, open: false, minutesToChange: d * 1440 + openMin - minutes, localTime: label }
      }
    }
    return { id: ex.id, name: ex.name, open: false, minutesToChange: 0, localTime: label }
  })
}

export function formatDuration(totalMinutes) {
  const d = Math.floor(totalMinutes / 1440)
  const h = Math.floor((totalMinutes % 1440) / 60)
  const m = totalMinutes % 60
  if (d > 0) return `${d}d ${h}h`
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}
