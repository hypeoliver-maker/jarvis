// Shared vocabulary for portfolios. WHICH accounts exist, in which currency, is user data (see profile.js and the
// setup wizard) - nothing about a particular person's banks or currency lives in code.

/** Balance / allocation buckets, in display order. */
export const ASSET_CLASSES = ['stock', 'etf', 'crypto', 'cash']

/** Classes a live-priced position can belong to (cash is balance-only). */
export const POSITION_CLASSES = ['stock', 'etf', 'crypto']

export const PRICE_SOURCES = ['yahoo', 'coingecko', 'manual']

export const CLASS_META = {
  stock: { label: 'Stocks', color: '#38e1ff' },
  etf: { label: 'ETFs', color: '#8b7cff' },
  crypto: { label: 'Crypto', color: '#ffb547' },
  cash: { label: 'Cash', color: '#7f9bb0' },
}
