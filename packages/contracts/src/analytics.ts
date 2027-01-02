import { z } from 'zod'
import { DateOnlySchema } from './receipt.js'

export const AnalyticsPeriodNameSchema = z.enum(['today', 'week', 'month', 'prev_month', 'year'])
export type AnalyticsPeriodName = z.infer<typeof AnalyticsPeriodNameSchema>

export const AnalyticsGranularitySchema = z.enum(['day', 'week', 'month'])
export type AnalyticsGranularity = z.infer<typeof AnalyticsGranularitySchema>

export const ANALYTICS_MAX_RANGE_DAYS = 366

function dayNumber(iso: string): number | null {
  const time = Date.parse(`${iso}T00:00:00.000Z`)
  if (Number.isNaN(time)) return null
  if (new Date(time).toISOString().slice(0, 10) !== iso) return null
  return Math.round(time / 86_400_000)
}

export function analyticsRangeDays(from: string, to: string): number | null {
  const start = dayNumber(from)
  const end = dayNumber(to)
  if (start === null || end === null) return null
  return end - start + 1
}

export const AnalyticsQuerySchema = z
  .object({
    period: AnalyticsPeriodNameSchema.optional(),
    from: DateOnlySchema.optional(),
    to: DateOnlySchema.optional(),
    granularity: AnalyticsGranularitySchema.optional(),
  })
  .refine((query) => (query.from === undefined) === (query.to === undefined), {
    message: 'from и to задаются вместе',
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from позже to',
  })
  .refine(
    (query) => {
      if (!query.from || !query.to) return true
      const days = analyticsRangeDays(query.from, query.to)
      return days !== null && days <= ANALYTICS_MAX_RANGE_DAYS
    },
    { message: `Период не длиннее ${ANALYTICS_MAX_RANGE_DAYS} дней` },
  )

export type AnalyticsQuery = z.infer<typeof AnalyticsQuerySchema>

export const AnalyticsDateRangeSchema = z.object({
  from: DateOnlySchema,
  to: DateOnlySchema,
})

export const ExcludedCurrencySchema = z.object({
  currency: z.string().length(3),
  receiptCount: z.number().int().nonnegative(),
})

export const AnalyticsSummarySchema = z.object({
  period: AnalyticsDateRangeSchema,
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  receiptCount: z.number().int().nonnegative(),
  averageReceiptMinor: z.number().int(),
  previousPeriod: z.object({
    totalMinor: z.number().int(),
    changePercent: z.number().nullable(),
  }),
  excludedCurrencies: z.array(ExcludedCurrencySchema),
})

export type AnalyticsSummary = z.infer<typeof AnalyticsSummarySchema>

export const AnalyticsCategoryItemSchema = z.object({
  categoryId: z.string().nullable(),
  slug: z.string(),
  amountMinor: z.number().int(),
  share: z.number(),
})

export const AnalyticsByCategorySchema = z.object({
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  items: z.array(AnalyticsCategoryItemSchema),
  excludedCurrencies: AnalyticsSummarySchema.shape.excludedCurrencies,
})

export type AnalyticsByCategory = z.infer<typeof AnalyticsByCategorySchema>

export const AnalyticsMerchantItemSchema = z.object({
  merchantId: z.string().nullable(),
  name: z.string().nullable(),
  amountMinor: z.number().int(),
  share: z.number(),
})

export const AnalyticsByMerchantSchema = z.object({
  currency: z.string().length(3),
  totalMinor: z.number().int(),
  items: z.array(AnalyticsMerchantItemSchema),
  excludedCurrencies: AnalyticsSummarySchema.shape.excludedCurrencies,
})

export type AnalyticsByMerchant = z.infer<typeof AnalyticsByMerchantSchema>

export const AnalyticsTimelinePointSchema = z.object({
  date: DateOnlySchema,
  amountMinor: z.number().int(),
  receiptCount: z.number().int().nonnegative(),
})

export const AnalyticsTimelineSchema = z.object({
  currency: z.string().length(3),
  points: z.array(AnalyticsTimelinePointSchema),
  excludedCurrencies: AnalyticsSummarySchema.shape.excludedCurrencies,
})

export type AnalyticsTimeline = z.infer<typeof AnalyticsTimelineSchema>

export const AnalyticsOverviewSchema = z.object({
  summary: AnalyticsSummarySchema,
  byCategory: AnalyticsByCategorySchema.omit({ excludedCurrencies: true }),
  timeline: AnalyticsTimelineSchema.omit({ excludedCurrencies: true }),
})

export type AnalyticsOverview = z.infer<typeof AnalyticsOverviewSchema>
