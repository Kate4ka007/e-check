import { describe, expect, it } from 'vitest'
import {
  AdvancedBudgetInputSchema,
  BudgetAlertDismissSchema,
  BudgetSettingsSchema,
  calendarPeriodOf,
  normalizeStoreName,
  prorateBudgetLimit,
  rolloverAmount,
  storeMatches,
} from './advanced-budget.js'
import { budgetUsage } from './budget.js'

const base = { name: 'Еда', period: 'month', limitMinor: 1_500_000 } as const

describe('AdvancedBudgetInputSchema', () => {
  it('accepts a category group with defaults', () => {
    const parsed = AdvancedBudgetInputSchema.parse({
      ...base,
      scope: 'categories',
      categories: ['transport', 'health', 'household'],
    })
    expect(parsed.rollover).toBe(false)
    expect(parsed.warningPercent).toBe(80)
    expect(parsed.store).toBeNull()
  })

  it('accepts a total limit and a store limit', () => {
    expect(AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'total' }).success).toBe(true)
    expect(
      AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'store', store: ' Ozon ' }).data?.store,
    ).toBe('Ozon')
  })

  it('accepts every period', () => {
    for (const period of ['week', 'month', 'quarter', 'year']) {
      expect(AdvancedBudgetInputSchema.safeParse({ ...base, period, scope: 'total' }).success).toBe(
        true,
      )
    }
  })

  it('rejects inconsistent scopes', () => {
    expect(AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'categories' }).success).toBe(
      false,
    )
    expect(
      AdvancedBudgetInputSchema.safeParse({
        ...base,
        scope: 'categories',
        categories: ['groceries', 'groceries'],
      }).success,
    ).toBe(false)
    expect(
      AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'store', store: '  ' }).success,
    ).toBe(false)
    expect(
      AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'total', categories: ['groceries'] })
        .success,
    ).toBe(false)
  })

  it('makes the name optional', () => {
    expect(AdvancedBudgetInputSchema.parse({ ...base, name: ' ', scope: 'total' }).name).toBe('')
    expect(
      AdvancedBudgetInputSchema.parse({
        scope: 'categories',
        categories: ['groceries'],
        period: 'month',
        limitMinor: 60000,
      }),
    ).toMatchObject({ name: '', rollover: false, warningPercent: 80 })
  })

  it('rejects bad names, thresholds and periods', () => {
    expect(
      AdvancedBudgetInputSchema.safeParse({ ...base, name: 'x'.repeat(61), scope: 'total' })
        .success,
    ).toBe(false)
    for (const warningPercent of [0, 101, 50.5]) {
      expect(
        AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'total', warningPercent }).success,
      ).toBe(false)
    }
    expect(
      AdvancedBudgetInputSchema.safeParse({ ...base, scope: 'total', period: 'day' }).success,
    ).toBe(false)
  })
})

describe('rolloverAmount', () => {
  it('carries the unspent part only', () => {
    expect(rolloverAmount(10000, 7000)).toBe(3000)
    expect(rolloverAmount(10000, 12000)).toBe(0)
    expect(rolloverAmount(10000, -500)).toBe(10000)
  })
})

describe('budgetUsage with a custom threshold', () => {
  it('warns from the given percent', () => {
    expect(budgetUsage(6000, 10000, 60).level).toBe('warning')
    expect(budgetUsage(6000, 10000).level).toBe('ok')
    expect(budgetUsage(9500, 10000, 100).level).toBe('ok')
  })
})

describe('normalizeStoreName', () => {
  it('matches the merchant normalization', () => {
    expect(normalizeStoreName('  OZON   Маркет ')).toBe('ozon маркет')
  })
})

describe('storeMatches', () => {
  it('matches a picked store exactly, ignoring case and spaces', () => {
    expect(storeMatches('OZON  Маркет', 'ozon маркет', 'exact')).toBe(true)
    expect(storeMatches('OZON Маркет', 'Ozon', 'exact')).toBe(false)
  })

  it('matches a typed name by part of the store name', () => {
    expect(storeMatches('OZON Маркет', 'ozon', 'contains')).toBe(true)
    expect(storeMatches('Евроопт', 'ozon', 'contains')).toBe(false)
    expect(storeMatches(null, 'ozon', 'contains')).toBe(false)
  })

  it('defaults typed stores to contains', () => {
    expect(
      AdvancedBudgetInputSchema.parse({ ...base, scope: 'store', store: 'Ozon' }).storeMatch,
    ).toBe('contains')
  })
})

describe('calendarPeriodOf', () => {
  it('recognises whole calendar periods', () => {
    expect(calendarPeriodOf('2026-11-30', '2026-12-06')).toBe('week')
    expect(calendarPeriodOf('2026-11-01', '2026-11-30')).toBe('month')
    expect(calendarPeriodOf('2026-10-01', '2026-12-31')).toBe('quarter')
    expect(calendarPeriodOf('2026-01-01', '2026-03-31')).toBe('quarter')
    expect(calendarPeriodOf('2026-01-01', '2026-12-31')).toBe('year')
  })

  it('returns null for other ranges', () => {
    expect(calendarPeriodOf('2026-12-01', '2026-12-07')).toBeNull()
    expect(calendarPeriodOf('2026-11-01', '2026-11-29')).toBeNull()
    expect(calendarPeriodOf('2026-02-01', '2026-04-30')).toBeNull()
    expect(calendarPeriodOf('2026-10-01', '2026-12-30')).toBeNull()
  })
})

describe('BudgetAlertDismissSchema', () => {
  it('requires a budget id, a period start and a level', () => {
    expect(
      BudgetAlertDismissSchema.safeParse({
        budgetId: '2c0d3be1-75da-44f3-a1e4-bee4dee9cffd',
        periodFrom: '2026-11-01',
        level: 'over',
      }).success,
    ).toBe(true)
    expect(
      BudgetAlertDismissSchema.safeParse({ budgetId: 'x', periodFrom: '2026-11-01', level: 'ok' })
        .success,
    ).toBe(false)
  })
})

describe('prorateBudgetLimit', () => {
  it('keeps the limit for its own period', () => {
    expect(prorateBudgetLimit(60000, 'month', '2026-02-01', '2026-02-28')).toBe(60000)
    expect(prorateBudgetLimit(60000, 'month', '2026-11-01', '2026-11-30')).toBe(60000)
    expect(prorateBudgetLimit(7000, 'week', '2026-11-30', '2026-12-06')).toBe(7000)
    expect(prorateBudgetLimit(90000, 'quarter', '2026-10-01', '2026-12-31')).toBe(90000)
  })

  it('multiplies for whole longer periods', () => {
    expect(prorateBudgetLimit(60000, 'month', '2026-01-01', '2026-12-31')).toBe(720000)
    expect(prorateBudgetLimit(60000, 'month', '2026-10-01', '2026-12-31')).toBe(180000)
    expect(prorateBudgetLimit(90000, 'quarter', '2026-01-01', '2026-12-31')).toBe(360000)
  })

  it('prorates by days otherwise', () => {
    expect(prorateBudgetLimit(30000, 'month', '2026-11-01', '2026-11-07')).toBe(7000)
    expect(prorateBudgetLimit(3100, 'month', '2026-10-31', '2026-11-01')).toBe(203)
    expect(prorateBudgetLimit(10000, 'month', '2026-11-30', '2026-12-06')).toBe(2269)
    expect(prorateBudgetLimit(7000, 'week', '2026-11-01', '2026-11-30')).toBe(30000)
    expect(prorateBudgetLimit(365000, 'year', '2026-11-01', '2026-11-30')).toBe(30000)
  })
})

describe('BudgetSettingsSchema', () => {
  it('accepts only compact or detailed views', () => {
    expect(BudgetSettingsSchema.safeParse({ view: 'compact' }).success).toBe(true)
    expect(BudgetSettingsSchema.safeParse({ view: 'detailed' }).success).toBe(true)
    expect(BudgetSettingsSchema.safeParse({ view: 'full' }).success).toBe(false)
    expect(BudgetSettingsSchema.safeParse({}).success).toBe(false)
  })
})
