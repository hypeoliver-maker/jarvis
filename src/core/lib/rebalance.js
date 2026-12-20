import { ASSET_CLASSES } from '../config/portfolios.js'
import { parseAmount } from './format.js'

/** Reads the target-allocation strings from settings. Returns null when none are set. */
export function parseTargets(raw) {
  const filled = ASSET_CLASSES.filter((c) => String(raw?.[c] ?? '').trim() !== '')
  if (!filled.length) return null
  const values = {}
  for (const c of ASSET_CLASSES) {
    const v = parseAmount(raw?.[c])
    values[c] = Number.isFinite(v) && v >= 0 ? v : 0
  }
  const sum = ASSET_CLASSES.reduce((s, c) => s + values[c], 0)
  return { values, sum, valid: Math.abs(sum - 100) < 0.01 && filled.every((c) => Number.isFinite(parseAmount(raw[c]))) }
}

/**
 * Drift of the actual allocation from the target, plus the DKK that would have to move per class.
 * Pure arithmetic on the user's own targets.
 */
export function rebalancePlan(allocation, netWorth, targets) {
  return allocation.map((a) => {
    const target = targets.values[a.assetClass] / 100
    return { assetClass: a.assetClass, actual: a.weight, target, drift: a.weight - target, move: (target - a.weight) * netWorth }
  })
}
