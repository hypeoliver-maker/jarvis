import { describe, expect, it } from 'vitest'
import { createActivity } from './activity.js'

describe('activity store', () => {
  it('tracks concurrent work by label and notifies subscribers', () => {
    const a = createActivity()
    const seen = []
    a.subscribe(() => seen.push(a.getSnapshot().busy))
    const doneA = a.begin('PRICES')
    const doneB = a.begin('NEWS')
    a.begin('PRICES')
    expect(a.getSnapshot()).toMatchObject({ busy: 3, labels: ['PRICES', 'NEWS'] })
    doneA()
    doneA() // idempotent
    doneB()
    expect(a.getSnapshot()).toMatchObject({ busy: 1, labels: ['PRICES'] })
    expect(seen).toEqual([1, 2, 3, 2, 1])
  })

  it('a pulse is visible for its duration and then disappears by the clock', () => {
    let t = 1000
    const a = createActivity(() => t)
    a.pulse('ANALYZING', 500)
    expect(a.getSnapshot().pulse).toMatchObject({ label: 'ANALYZING' })
    t = 1600
    expect(a.getSnapshot().pulse).toBeNull()
  })

  it('returns a stable snapshot between changes (required by useSyncExternalStore)', () => {
    const a = createActivity()
    expect(a.getSnapshot()).toBe(a.getSnapshot())
    a.begin('X')
    const s = a.getSnapshot()
    expect(a.getSnapshot()).toBe(s)
  })
})
