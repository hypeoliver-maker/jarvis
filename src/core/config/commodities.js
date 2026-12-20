// Commodities the dashboard can track: front-month futures on Yahoo Finance (live, near-24h). Prices are in USD per `unit`
// (grains, coffee and sugar are quoted in US cents and scaled to dollars by the Yahoo service, like London pence).

export const COMMODITIES = [
  { id: 'wti', symbol: 'CL=F', name: 'Crude oil (WTI)', short: 'WTI', unit: 'bbl', group: 'Energy' },
  { id: 'brent', symbol: 'BZ=F', name: 'Brent crude', short: 'Brent', unit: 'bbl', group: 'Energy' },
  { id: 'natgas', symbol: 'NG=F', name: 'Natural gas', short: 'Nat gas', unit: 'MMBtu', group: 'Energy' },
  { id: 'gold', symbol: 'GC=F', name: 'Gold', short: 'Gold', unit: 'oz', group: 'Metals' },
  { id: 'silver', symbol: 'SI=F', name: 'Silver', short: 'Silver', unit: 'oz', group: 'Metals' },
  { id: 'copper', symbol: 'HG=F', name: 'Copper', short: 'Copper', unit: 'lb', group: 'Metals' },
  { id: 'platinum', symbol: 'PL=F', name: 'Platinum', short: 'Platinum', unit: 'oz', group: 'Metals' },
  { id: 'palladium', symbol: 'PA=F', name: 'Palladium', short: 'Palladium', unit: 'oz', group: 'Metals' },
  { id: 'wheat', symbol: 'ZW=F', name: 'Wheat', short: 'Wheat', unit: 'bu', group: 'Agriculture' },
  { id: 'corn', symbol: 'ZC=F', name: 'Corn', short: 'Corn', unit: 'bu', group: 'Agriculture' },
  { id: 'soy', symbol: 'ZS=F', name: 'Soybeans', short: 'Soybeans', unit: 'bu', group: 'Agriculture' },
  { id: 'coffee', symbol: 'KC=F', name: 'Coffee', short: 'Coffee', unit: 'lb', group: 'Agriculture' },
  { id: 'sugar', symbol: 'SB=F', name: 'Sugar', short: 'Sugar', unit: 'lb', group: 'Agriculture' },
  { id: 'cocoa', symbol: 'CC=F', name: 'Cocoa', short: 'Cocoa', unit: 't', group: 'Agriculture' },
]

export const COMMODITY_IDS = COMMODITIES.map((c) => c.id)
export const DEFAULT_COMMODITIES = ['wti', 'brent', 'natgas', 'gold', 'silver', 'copper', 'platinum', 'wheat']
export const MAX_COMMODITIES = 12

// Market "sentinels": broad readings that move when something big happens. Used by the alert engine, not shown as a panel.
export const SENTINELS = [
  { symbol: '^GSPC', name: 'S&P 500', kind: 'index' },
  { symbol: '^IXIC', name: 'Nasdaq', kind: 'index' },
  { symbol: '^DJI', name: 'Dow Jones', kind: 'index' },
  { symbol: '^STOXX50E', name: 'Euro Stoxx 50', kind: 'index' },
  { symbol: '^N225', name: 'Nikkei 225', kind: 'index' },
  { symbol: '^VIX', name: 'VIX (fear index)', kind: 'vol' },
]
