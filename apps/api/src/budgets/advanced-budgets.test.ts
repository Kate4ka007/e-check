import { describe, expect, it } from 'vitest'
import { budgetPeriodRange, previousBudgetPeriodRange } from './advanced-budget-period'
import { budgetRollover, budgetSpent, type BudgetReceipt } from './advanced-budget-spending'

describe('budgetPeriodRange', () => {
  it('builds calendar periods', () => {
    expect(budgetPeriodRange('week', '2026-11-30')).toEqual({
      from: '2026-11-30',
      to: '2026-12-06',
    })
    expect(budgetPeriodRange('month', '2026-02-10')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(budgetPeriodRange('quarter', '2026-11-30')).toEqual({
      from: '2026-10-01',
      to: '2026-12-31',
    })
    expect(budgetPeriodRange('year', '2026-11-30')).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    })
  })

  it('finds the previous period', () => {
    expect(previousBudgetPeriodRange('week', budgetPeriodRange('week', '2026-11-30'))).toEqual({
      from: '2026-11-23',
      to: '2026-11-29',
    })
    expect(
      previousBudgetPeriodRange('quarter', budgetPeriodRange('quarter', '2026-02-15')),
    ).toEqual({ from: '2025-10-01', to: '2025-12-31' })
    expect(previousBudgetPeriodRange('month', budgetPeriodRange('month', '2026-03-31'))).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
  })
})

function receipt(
  partial: Partial<BudgetReceipt> & Pick<BudgetReceipt, 'totalMinor'>,
): BudgetReceipt {
  return { purchasedAt: '2026-11-10', currency: 'BYN', items: [], merchant: null, ...partial }
}

describe('budgetSpent', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' }
  const receipts = [
    receipt({
      totalMinor: 1000,
      merchant: 'ozon маркет',
      items: [
        { categoryId: 'g', slug: 'groceries', totalPriceMinor: 600 },
        { categoryId: 't', slug: 'transport', totalPriceMinor: 300 },
      ],
    }),
    receipt({
      totalMinor: 500,
      merchant: 'евроопт',
      items: [{ categoryId: 'h', slug: 'health', totalPriceMinor: 500 }],
    }),
    receipt({ totalMinor: 700, purchasedAt: '2026-10-31' }),
    receipt({ totalMinor: 900, currency: 'USD' }),
  ]

  it('sums everything for a total limit', () => {
    expect(
      budgetSpent(
        { scope: 'total', categories: [], store: null, storeMatch: 'contains', currency: 'BYN' },
        receipts,
        range,
      ),
    ).toBe(1500)
  })

  it('sums a category group including the uncategorized gap', () => {
    const budget = {
      scope: 'categories' as const,
      store: null,
      storeMatch: 'contains' as const,
      currency: 'BYN',
    }
    expect(budgetSpent({ ...budget, categories: ['transport', 'health'] }, receipts, range)).toBe(
      800,
    )
    expect(budgetSpent({ ...budget, categories: ['uncategorized'] }, receipts, range)).toBe(100)
  })

  it('matches stores by part of the name, case-insensitively', () => {
    const budget = { scope: 'store' as const, categories: [], currency: 'BYN' }
    const contains = { ...budget, storeMatch: 'contains' as const }
    expect(budgetSpent({ ...contains, store: ' OZON ' }, receipts, range)).toBe(1000)
    expect(budgetSpent({ ...contains, store: 'Лента' }, receipts, range)).toBe(0)
  })

  it('matches a picked store exactly', () => {
    const exact = {
      scope: 'store' as const,
      categories: [],
      currency: 'BYN',
      storeMatch: 'exact' as const,
    }
    expect(budgetSpent({ ...exact, store: 'ozon' }, receipts, range)).toBe(0)
    expect(budgetSpent({ ...exact, store: 'OZON Маркет' }, receipts, range)).toBe(1000)
  })
})

describe('budgetRollover', () => {
  const previous = { from: '2026-10-01', to: '2026-10-31' }

  it('carries the unspent part of the previous period', () => {
    expect(
      budgetRollover({ rollover: true, limitMinor: 10000 }, '2026-09-15', previous, 7000),
    ).toBe(3000)
  })

  it('carries nothing when switched off, overspent or created later', () => {
    expect(budgetRollover({ rollover: false, limitMinor: 10000 }, '2026-09-15', previous, 0)).toBe(
      0,
    )
    expect(
      budgetRollover({ rollover: true, limitMinor: 10000 }, '2026-09-15', previous, 12000),
    ).toBe(0)
    expect(budgetRollover({ rollover: true, limitMinor: 10000 }, '2026-11-30', previous, 0)).toBe(0)
  })
})
