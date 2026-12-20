// Tests your Finnhub API key with one call for AAPL. Run:  node scripts/test-finnhub.mjs
//
// The key is read from the FINNHUB_API_KEY environment variable so it never sits in a file (only its
// last 4 characters are printed).
//
//   PowerShell:  $env:FINNHUB_API_KEY = "<your key>"
//                node scripts/test-finnhub.mjs

const SYMBOL = 'AAPL'
const KEY = process.env.FINNHUB_API_KEY?.trim()
const URL_ = `https://finnhub.io/api/v1/quote?symbol=${SYMBOL}`

const show = (label, value) => console.log(`  ${label.padEnd(12)} ${value}`)

// Exit code via process.exitCode (not process.exit) - exiting right after fetch trips a libuv
// assertion on Windows.
async function main() {
  console.log(`\nFinnhub /quote - ${SYMBOL}`)

  if (!KEY) {
    show('Error', 'FINNHUB_API_KEY is not set (see the top of this file).')
    return 1
  }

  show('URL', URL_)
  show('Header', `X-Finnhub-Token: ${'*'.repeat(8)}${KEY.slice(-4)}`)

  let res, text, ms
  try {
    const started = Date.now()
    res = await fetch(URL_, { headers: { 'X-Finnhub-Token': KEY, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
    text = await res.text()
    ms = Date.now() - started
  } catch (e) {
    show('Error', `Network error: ${e.message}`)
    return 1
  }

  show('HTTP', `${res.status} ${res.statusText} (${ms} ms)`)
  console.log('  Response:')
  console.log(text.slice(0, 500).replace(/^/gm, '    '))

  // Finnhub: 401 invalid/missing key, 403 the plan does not cover the endpoint, 429 rate limit.
  if (res.ok) {
    const q = JSON.parse(text)
    if (typeof q.c === 'number' && q.c > 0) {
      show('Verdict', 'KEY WORKS - the call was accepted')
      show('Price', `${q.c} USD  (${q.dp >= 0 ? '+' : ''}${q.dp?.toFixed(2)}% today)`)
      show('Prev. close', q.pc)
      show('Timestamp', new Date(q.t * 1000).toLocaleString())
      return 0
    }
    show('Verdict', 'The call was accepted but the response is empty (all zeros) - check the symbol/market')
    return 1
  }
  if (res.status === 401) show('Verdict', 'REJECTED - the key is invalid or missing')
  else if (res.status === 403) show('Verdict', 'KEY IS VALID, but your plan does not include this endpoint')
  else if (res.status === 429) show('Verdict', 'RATE LIMITED - too many calls (free plan: 60/min). The key may still be valid')
  else show('Verdict', `Unexpected response (${res.status})`)
  return 1
}

process.exitCode = await main()
console.log()
