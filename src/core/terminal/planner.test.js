import { describe, expect, it } from 'vitest'
import { plannerPrompt, plannerSchema, parsePlan } from './planner.js'

const plan = (o, input = 'x') => parsePlan(JSON.stringify(o), input)

describe('parsePlan', () => {
  it('turns "show" into a view command made of the user\'s own words, so the existing parser reads account / class / sort from them', () => {
    const input = 'I want to look at my crypto holdings sorted by size'
    expect(plan({ intent: 'x', show: 'table', tools: [] }, input).view).toBe(`table ${input}`)
    expect(plan({ show: 'chart', tools: [] }, 'show me the last month').view).toBe('chart show me the last month')
    expect(plan({ show: 'breakdown', tools: [] }, 'open a breakdown by account').view).toBe('breakdown open a breakdown by account')
  })

  it('does not switch the screen unless the user asked to see something, whatever the model says', () => {
    expect(plan({ show: 'breakdown', tools: [] }, 'which holdings contributed most to today?').view).toBeNull()
    expect(plan({ show: 'chart', tools: [] }, 'how has my net worth developed?').view).toBeNull()
    expect(plan({ show: 'table', tools: [] }, 'list everything in my Horizon Portfolio').view).toBeNull()
    expect(plan({ show: 'chart', tools: [] }, 'vis mig en graf').view).toMatch(/^chart/)
    expect(plan({ show: 'none', tools: [] }, 'show me the chart').view).toBeNull()
  })

  it('keeps only known tools with sane arguments, at most three', () => {
    const p = plan({ show: 'none', tools: [
      { tool: 'scenario', target: 'crypto', change_pct: -30 },
      { tool: 'delete_everything', target: 'x' },
      { tool: 'calc', expression: '1 + 2', extra: 'ignored' },
      { tool: 'holdings', target: 'a'.repeat(500) },
      { tool: 'market' },
    ] })
    expect(p.tools.map((t) => t.tool)).toEqual(['scenario', 'calc', 'holdings'])
    expect(p.tools[0]).toEqual({ tool: 'scenario', target: 'crypto', change_pct: -30 })
    expect(p.tools[1]).toEqual({ tool: 'calc', expression: '1 + 2' })
    expect(p.tools[2].target).toHaveLength(80)
  })

  it('passes an amount to the deposit tool only when it is a number', () => {
    expect(plan({ show: 'none', tools: [{ tool: 'deposit', target: 'crypto', amount: 100000 }] }).tools[0]).toEqual({ tool: 'deposit', target: 'crypto', amount: 100000 })
    expect(plan({ show: 'none', tools: [{ tool: 'deposit', target: 'crypto', amount: '100000; drop' }] }).tools[0]).toEqual({ tool: 'deposit', target: 'crypto' })
  })

  it('passes a sort and an order to the holdings tool only when they are valid', () => {
    const good = plan({ show: 'none', tools: [{ tool: 'holdings', target: 'etf', sort: 'pnl', order: 'high' }] })
    expect(good.tools[0]).toEqual({ tool: 'holdings', target: 'etf', sort: 'pnl', order: 'high' })
    const bad = plan({ show: 'none', tools: [{ tool: 'holdings', target: 'etf', sort: 'DROP TABLE', order: 'sideways' }] })
    expect(bad.tools[0]).toEqual({ tool: 'holdings', target: 'etf' })
  })

  it('treats anything unreadable as "no view, no tools" and never throws', () => {
    for (const raw of ['', 'not json', 'null', '[]', '"x"', '{"tools":"nope"}', '{"show":7}']) expect(parsePlan(raw, 'show me the chart')).toMatchObject({ view: null, tools: [] })
  })
})

describe('the planner request', () => {
  const portfolios = [{ name: 'Broker One' }, { name: 'Savings' }]

  it('has a schema that forces a known "show" and known tools', () => {
    const s = plannerSchema()
    expect(s.properties.show.enum).toEqual(['none', 'chart', 'table', 'breakdown'])
    expect(s.properties.tools.items.properties.tool.enum).toEqual(['scenario', 'deposit', 'calc', 'holdings', 'market', 'quality', 'overview', 'exposure', 'unusual'])
    expect(s.required).toEqual(['intent', 'show', 'tools'])
  })

  it('shows the model the real account names and figures, and examples that use them', () => {
    const p = plannerPrompt(portfolios, 'net worth 100; Stocks 60')
    expect(p).toMatch(/Accounts: Broker One; Savings\./)
    expect(p).toMatch(/Key figures .*net worth 100; Stocks 60/)
    expect(p).toMatch(/"what is in Broker One\?"/)
  })
})
