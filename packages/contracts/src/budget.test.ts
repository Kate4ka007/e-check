import { describe, expect, it } from 'vitest'
import { BudgetSlugSchema, budgetUsage } from './budget.js'

describe('budgetUsage', () => {
  it('is ok below 80%', () => {
    expect(budgetUsage(7000, 10000)).toEqual({ percent: 70, remainingMinor: 3000, level: 'ok' })
  })

  it('warns from 80% up to the limit', () => {
    expect(budgetUsage(8000, 10000).level).toBe('warning')
    expect(budgetUsage(10000, 10000)).toEqual({
      percent: 100,
      remainingMinor: 0,
      level: 'warning',
    })
  })

  it('is over above the limit', () => {
    expect(budgetUsage(12500, 10000)).toEqual({
      percent: 125,
      remainingMinor: -2500,
      level: 'over',
    })
  })

  it('ignores refunds below zero', () => {
    expect(budgetUsage(-500, 10000)).toEqual({ percent: 0, remainingMinor: 10000, level: 'ok' })
  })
})

describe('BudgetSlugSchema', () => {
  it('accepts system categories and uncategorized', () => {
    expect(BudgetSlugSchema.safeParse('groceries').success).toBe(true)
    expect(BudgetSlugSchema.safeParse('uncategorized').success).toBe(true)
    expect(BudgetSlugSchema.safeParse('unknown').success).toBe(false)
  })
})
