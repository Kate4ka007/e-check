import { rolloverAmount, storeMatches, type AdvancedBudget } from '@receipt-tracker/contracts'
import { categoryBreakdown, type AnalyticsReceipt } from '../analytics/aggregate'
import type { DateRange } from '../analytics/period'

export type BudgetReceipt = AnalyticsReceipt & { merchant: string | null }

export function budgetSpent(
  budget: Pick<AdvancedBudget, 'scope' | 'categories' | 'store' | 'storeMatch' | 'currency'>,
  receipts: BudgetReceipt[],
  range: DateRange,
): number {
  const inRange = receipts.filter(
    (receipt) =>
      receipt.currency === budget.currency &&
      receipt.purchasedAt >= range.from &&
      receipt.purchasedAt <= range.to,
  )

  if (budget.scope === 'total') {
    return inRange.reduce((sum, receipt) => sum + receipt.totalMinor, 0)
  }

  if (budget.scope === 'store') {
    return inRange
      .filter((receipt) => storeMatches(receipt.merchant, budget.store, budget.storeMatch))
      .reduce((sum, receipt) => sum + receipt.totalMinor, 0)
  }

  const slugs = new Set<string>(budget.categories)
  return categoryBreakdown(inRange)
    .items.filter((item) => slugs.has(item.slug))
    .reduce((sum, item) => sum + item.amountMinor, 0)
}

export function budgetRollover(
  budget: Pick<AdvancedBudget, 'rollover' | 'limitMinor'>,
  createdOn: string,
  previous: DateRange,
  previousSpentMinor: number,
): number {
  if (!budget.rollover || createdOn > previous.to) return 0
  return rolloverAmount(budget.limitMinor, previousSpentMinor)
}
