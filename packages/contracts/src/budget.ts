import { z } from 'zod'
import { CATEGORY_SLUGS, UNCATEGORIZED_SLUG } from './category.js'

export const BUDGET_LIMIT_MAX_MINOR = 1_000_000_000
export const BUDGET_WARNING_PERCENT = 80

export const BUDGET_SLUGS = [...CATEGORY_SLUGS, UNCATEGORIZED_SLUG] as const

export const BudgetSlugSchema = z.enum(BUDGET_SLUGS)
export type BudgetSlug = z.infer<typeof BudgetSlugSchema>

export type BudgetLevel = 'ok' | 'warning' | 'over'

export type BudgetUsage = {
  percent: number
  remainingMinor: number
  level: BudgetLevel
}

export function budgetUsage(
  spentMinor: number,
  limitMinor: number,
  warningPercent = BUDGET_WARNING_PERCENT,
): BudgetUsage {
  const spent = Math.max(0, spentMinor)
  const percent = limitMinor > 0 ? Math.round((spent / limitMinor) * 100) : 0
  const level: BudgetLevel =
    spent > limitMinor ? 'over' : percent >= warningPercent ? 'warning' : 'ok'
  return { percent, remainingMinor: limitMinor - spent, level }
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function lastDayOfMonth(iso: string): string {
  const [year, month] = iso.split('-').map(Number)
  const day = daysInMonth(year ?? 1970, month ?? 1)
  return `${iso.slice(0, 7)}-${String(day).padStart(2, '0')}`
}

export function isWholeMonth(from: string, to: string): boolean {
  return from.endsWith('-01') && from.slice(0, 7) === to.slice(0, 7) && to === lastDayOfMonth(from)
}

export function isWholeYear(from: string, to: string): boolean {
  const year = from.slice(0, 4)
  return from === `${year}-01-01` && to === `${year}-12-31`
}
