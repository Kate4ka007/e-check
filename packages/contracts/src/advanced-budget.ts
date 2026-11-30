import { z } from 'zod'
import { AnalyticsDateRangeSchema, analyticsRangeDays } from './analytics.js'
import {
  BUDGET_LIMIT_MAX_MINOR,
  BUDGET_WARNING_PERCENT,
  BudgetSlugSchema,
  daysInMonth,
  isWholeMonth,
  isWholeYear,
} from './budget.js'
import { DateOnlySchema } from './receipt.js'

export const ADVANCED_BUDGET_SCOPES = ['categories', 'total', 'store'] as const
export const AdvancedBudgetScopeSchema = z.enum(ADVANCED_BUDGET_SCOPES)
export type AdvancedBudgetScope = z.infer<typeof AdvancedBudgetScopeSchema>

export const ADVANCED_BUDGET_PERIODS = ['week', 'month', 'quarter', 'year'] as const
export const AdvancedBudgetPeriodSchema = z.enum(ADVANCED_BUDGET_PERIODS)
export type AdvancedBudgetPeriod = z.infer<typeof AdvancedBudgetPeriodSchema>

export const STORE_MATCH_MODES = ['exact', 'contains'] as const
export const StoreMatchSchema = z.enum(STORE_MATCH_MODES)
export type StoreMatch = z.infer<typeof StoreMatchSchema>

export const ADVANCED_BUDGET_NAME_MAX = 60
export const ADVANCED_BUDGET_STORE_MAX = 120

export function normalizeStoreName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ')
}

export const AdvancedBudgetInputSchema = z
  .object({
    name: z.string().trim().max(ADVANCED_BUDGET_NAME_MAX).default(''),
    scope: AdvancedBudgetScopeSchema,
    period: AdvancedBudgetPeriodSchema,
    limitMinor: z.number().int().positive().max(BUDGET_LIMIT_MAX_MINOR),
    rollover: z.boolean().default(false),
    warningPercent: z.number().int().min(1).max(100).default(BUDGET_WARNING_PERCENT),
    categories: z.array(BudgetSlugSchema).default([]),
    store: z.string().trim().max(ADVANCED_BUDGET_STORE_MAX).nullable().default(null),
    storeMatch: StoreMatchSchema.default('contains'),
  })
  .superRefine((input, ctx) => {
    if (input.scope === 'categories') {
      if (input.categories.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Выберите категории' })
      }
      if (new Set(input.categories).size !== input.categories.length) {
        ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Категории повторяются' })
      }
    } else if (input.categories.length > 0) {
      ctx.addIssue({ code: 'custom', path: ['categories'], message: 'Категории не нужны' })
    }
    if (input.scope === 'store') {
      if (!input.store) {
        ctx.addIssue({ code: 'custom', path: ['store'], message: 'Укажите магазин' })
      }
    } else if (input.store) {
      ctx.addIssue({ code: 'custom', path: ['store'], message: 'Магазин не нужен' })
    }
  })

export type AdvancedBudgetInput = z.infer<typeof AdvancedBudgetInputSchema>

export const AdvancedBudgetSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: AdvancedBudgetScopeSchema,
  period: AdvancedBudgetPeriodSchema,
  limitMinor: z.number().int().positive(),
  currency: z.string().length(3),
  rollover: z.boolean(),
  warningPercent: z.number().int().min(1).max(100),
  categories: z.array(BudgetSlugSchema),
  store: z.string().nullable(),
  storeMatch: StoreMatchSchema,
})

export type AdvancedBudget = z.infer<typeof AdvancedBudgetSchema>

export const AdvancedBudgetProgressSchema = z.object({
  budget: AdvancedBudgetSchema,
  period: AnalyticsDateRangeSchema,
  spentMinor: z.number().int(),
  rolloverMinor: z.number().int().nonnegative(),
  effectiveLimitMinor: z.number().int().positive(),
  matchesPeriod: z.boolean(),
})

export type AdvancedBudgetProgress = z.infer<typeof AdvancedBudgetProgressSchema>

export const AdvancedBudgetListSchema = z.object({
  currency: z.string().length(3),
  reportPeriod: AdvancedBudgetPeriodSchema.nullable(),
  items: z.array(AdvancedBudgetProgressSchema),
})

export type AdvancedBudgetList = z.infer<typeof AdvancedBudgetListSchema>

export const KnownStoreSchema = z.object({
  name: z.string(),
  receiptCount: z.number().int().nonnegative(),
})

export const KnownStoreListSchema = z.object({
  items: z.array(KnownStoreSchema),
})

export type KnownStoreList = z.infer<typeof KnownStoreListSchema>

export function rolloverAmount(limitMinor: number, previousSpentMinor: number): number {
  return Math.max(0, limitMinor - Math.max(0, previousSpentMinor))
}

export function storeMatches(merchant: string | null, store: string | null, match: StoreMatch) {
  if (!merchant || !store) return false
  const needle = normalizeStoreName(store)
  if (!needle) return false
  const haystack = normalizeStoreName(merchant)
  return match === 'exact' ? haystack === needle : haystack.includes(needle)
}

export function calendarPeriodOf(from: string, to: string): AdvancedBudgetPeriod | null {
  const days = analyticsRangeDays(from, to)
  if (days === null || days < 1) return null
  if (days === 7 && new Date(`${from}T00:00:00.000Z`).getUTCDay() === 1) return 'week'
  if (isWholeMonth(from, to)) return 'month'
  if (isWholeYear(from, to)) return 'year'
  const month = Number(from.slice(5, 7))
  if (from.endsWith('-01') && (month - 1) % 3 === 0 && from.slice(0, 4) === to.slice(0, 4)) {
    const endMonth = String(month + 2).padStart(2, '0')
    if (to.slice(5, 7) === endMonth && isWholeMonth(`${to.slice(0, 7)}-01`, to)) return 'quarter'
  }
  return null
}

function budgetPeriodDays(period: AdvancedBudgetPeriod, iso: string): number {
  const year = Number(iso.slice(0, 4))
  const month = Number(iso.slice(5, 7))
  if (period === 'week') return 7
  if (period === 'month') return daysInMonth(year, month)
  if (period === 'quarter') {
    const first = Math.floor((month - 1) / 3) * 3 + 1
    return daysInMonth(year, first) + daysInMonth(year, first + 1) + daysInMonth(year, first + 2)
  }
  return daysInMonth(year, 2) === 29 ? 366 : 365
}

export function prorateBudgetLimit(
  limitMinor: number,
  period: AdvancedBudgetPeriod,
  from: string,
  to: string,
): number {
  const start = Date.parse(`${from}T00:00:00.000Z`)
  const end = Date.parse(`${to}T00:00:00.000Z`)
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return 0
  let total = 0
  for (let time = start; time <= end; time += 86_400_000) {
    total += limitMinor / budgetPeriodDays(period, new Date(time).toISOString().slice(0, 10))
  }
  return Math.max(1, Math.round(total))
}

export const AdvancedBudgetRangeQuerySchema = z
  .object({ from: DateOnlySchema, to: DateOnlySchema })
  .refine((query) => {
    const days = analyticsRangeDays(query.from, query.to)
    return days !== null && days >= 1
  })

export const BUDGET_ALERT_LEVELS = ['warning', 'over'] as const
export const BudgetAlertLevelSchema = z.enum(BUDGET_ALERT_LEVELS)
export type BudgetAlertLevel = z.infer<typeof BudgetAlertLevelSchema>

export const BudgetAlertSchema = z.object({
  budgetId: z.string(),
  name: z.string(),
  scope: AdvancedBudgetScopeSchema,
  categories: z.array(BudgetSlugSchema),
  store: z.string().nullable(),
  level: BudgetAlertLevelSchema,
  period: AnalyticsDateRangeSchema,
  percent: z.number().int().nonnegative(),
  spentMinor: z.number().int(),
  limitMinor: z.number().int().positive(),
  currency: z.string().length(3),
})

export type BudgetAlert = z.infer<typeof BudgetAlertSchema>

export const BudgetAlertListSchema = z.object({
  items: z.array(BudgetAlertSchema),
})

export type BudgetAlertList = z.infer<typeof BudgetAlertListSchema>

export const BudgetAlertDismissSchema = z.object({
  budgetId: z.uuid(),
  periodFrom: DateOnlySchema,
  level: BudgetAlertLevelSchema,
})

export type BudgetAlertDismiss = z.infer<typeof BudgetAlertDismissSchema>

export const BUDGET_VIEWS = ['compact', 'detailed'] as const
export const BudgetViewSchema = z.enum(BUDGET_VIEWS)
export type BudgetView = z.infer<typeof BudgetViewSchema>

export const BudgetSettingsSchema = z.object({
  view: BudgetViewSchema,
})

export type BudgetSettings = z.infer<typeof BudgetSettingsSchema>
