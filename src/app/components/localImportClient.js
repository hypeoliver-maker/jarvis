import { platform } from '../../platform/index.js'

/** URL of the dev-server endpoint for one file in data/, cleaned for the given account and base currency. */
export function localFileUrl(filename, account, baseCurrency, { snapshot = false } = {}) {
  const q = new URLSearchParams({ name: filename, portfolio: account.id, portfolioName: account.name, kind: account.kind, currency: baseCurrency })
  if (snapshot) q.set('mode', 'snapshot')
  return platform.localApi(`/file?${q}`)
}
