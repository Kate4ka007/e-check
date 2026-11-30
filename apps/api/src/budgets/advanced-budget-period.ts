import type { AdvancedBudgetPeriod } from '@receipt-tracker/contracts'
import { addDays, monthRange, type DateRange } from '../analytics/period'

function startOfWeek(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return addDays(iso, -(weekday === 0 ? 6 : weekday - 1))
}

function quarterStart(iso: string): string {
  const month = Number(iso.slice(5, 7))
  const first = Math.floor((month - 1) / 3) * 3 + 1
  return `${iso.slice(0, 4)}-${String(first).padStart(2, '0')}-01`
}

export function budgetPeriodRange(period: AdvancedBudgetPeriod, today: string): DateRange {
  switch (period) {
    case 'week': {
      const from = startOfWeek(today)
      return { from, to: addDays(from, 6) }
    }
    case 'month':
      return monthRange(today, 0)
    case 'quarter': {
      const from = quarterStart(today)
      return { from, to: monthRange(from, 2).to }
    }
    case 'year': {
      const year = today.slice(0, 4)
      return { from: `${year}-01-01`, to: `${year}-12-31` }
    }
  }
}

export function previousBudgetPeriodRange(
  period: AdvancedBudgetPeriod,
  range: DateRange,
): DateRange {
  switch (period) {
    case 'week':
      return { from: addDays(range.from, -7), to: addDays(range.to, -7) }
    case 'month':
      return monthRange(range.from, -1)
    case 'quarter':
      return { from: monthRange(range.from, -3).from, to: monthRange(range.from, -1).to }
    case 'year': {
      const year = Number(range.from.slice(0, 4)) - 1
      return { from: `${year}-01-01`, to: `${year}-12-31` }
    }
  }
}
