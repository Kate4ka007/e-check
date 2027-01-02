import { Injectable } from '@nestjs/common'
import {
  ApiError,
  type AnalyticsByMerchant,
  type AnalyticsGranularity,
  type AnalyticsQuery,
} from '@receipt-tracker/contracts'
import { getUserId } from '../common/request-context'
import { PrismaService } from '../prisma/prisma.service'
import {
  buildTimeline,
  categoryBreakdown,
  changePercent,
  excludedCurrencies,
  merchantBreakdown,
  summarize,
  type AnalyticsMerchantReceipt,
} from './aggregate'
import { previousRange, resolveRange, type DateRange } from './period'

function dateForDb(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`)
}

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10)
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(query: AnalyticsQuery) {
    const user = await this.currentUser()
    const resolved = resolveRange(user.timezone, query)
    const granularity: AnalyticsGranularity = query.granularity ?? 'day'
    const [current, previous] = await Promise.all([
      this.load(resolved.range),
      this.load(previousRange(resolved)),
    ])
    const base = current.filter((receipt) => receipt.currency === user.baseCurrency)
    const previousBase = previous.filter((receipt) => receipt.currency === user.baseCurrency)
    const totals = summarize(base)
    const previousTotal = summarize(previousBase).totalMinor
    const breakdown = categoryBreakdown(base)

    return {
      summary: {
        period: resolved.range,
        currency: user.baseCurrency,
        ...totals,
        previousPeriod: {
          totalMinor: previousTotal,
          changePercent: changePercent(totals.totalMinor, previousTotal),
        },
        excludedCurrencies: excludedCurrencies(current, user.baseCurrency),
      },
      byCategory: { currency: user.baseCurrency, ...breakdown },
      timeline: {
        currency: user.baseCurrency,
        points: buildTimeline(base, resolved.range, granularity),
      },
    }
  }

  async summary(query: AnalyticsQuery) {
    const user = await this.currentUser()
    const resolved = resolveRange(user.timezone, query)
    const [current, previous] = await Promise.all([
      this.load(resolved.range),
      this.load(previousRange(resolved)),
    ])
    const base = current.filter((receipt) => receipt.currency === user.baseCurrency)
    const previousBase = previous.filter((receipt) => receipt.currency === user.baseCurrency)
    const totals = summarize(base)
    const previousTotal = summarize(previousBase).totalMinor

    return {
      period: resolved.range,
      currency: user.baseCurrency,
      ...totals,
      previousPeriod: {
        totalMinor: previousTotal,
        changePercent: changePercent(totals.totalMinor, previousTotal),
      },
      excludedCurrencies: excludedCurrencies(current, user.baseCurrency),
    }
  }

  async byCategory(query: AnalyticsQuery) {
    const user = await this.currentUser()
    const resolved = resolveRange(user.timezone, query)
    const current = await this.load(resolved.range)
    const receipts = current.filter((receipt) => receipt.currency === user.baseCurrency)
    const breakdown = categoryBreakdown(receipts)
    return {
      currency: user.baseCurrency,
      ...breakdown,
      excludedCurrencies: excludedCurrencies(current, user.baseCurrency),
    }
  }

  async byMerchant(query: AnalyticsQuery): Promise<AnalyticsByMerchant> {
    const user = await this.currentUser()
    const resolved = resolveRange(user.timezone, query)
    const current = await this.load(resolved.range)
    const receipts = current.filter((receipt) => receipt.currency === user.baseCurrency)
    const breakdown = merchantBreakdown(receipts)
    return {
      currency: user.baseCurrency,
      ...breakdown,
      excludedCurrencies: excludedCurrencies(current, user.baseCurrency),
    }
  }

  async timeline(query: AnalyticsQuery) {
    const user = await this.currentUser()
    const resolved = resolveRange(user.timezone, query)
    const granularity: AnalyticsGranularity = query.granularity ?? 'day'
    const current = await this.load(resolved.range)
    const receipts = current.filter((receipt) => receipt.currency === user.baseCurrency)
    return {
      currency: user.baseCurrency,
      points: buildTimeline(receipts, resolved.range, granularity),
      excludedCurrencies: excludedCurrencies(current, user.baseCurrency),
    }
  }

  private async currentUser() {
    const userId = getUserId()
    if (!userId) {
      throw new ApiError('AUTH_UNAUTHENTICATED', 'Authentication required', 401)
    }

    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { timezone: true, baseCurrency: true },
    })
    if (!user) {
      throw new ApiError('AUTH_UNAUTHENTICATED', 'Authentication required', 401)
    }
    return user
  }

  private async load(range: DateRange): Promise<AnalyticsMerchantReceipt[]> {
    const rows = await this.prisma.scoped.receipt.findMany({
      where: {
        status: { in: ['CONFIRMED', 'ARCHIVED'] },
        totalMinor: { not: null },
        purchasedAt: { gte: dateForDb(range.from), lte: dateForDb(range.to) },
      },
      select: {
        purchasedAt: true,
        currency: true,
        totalMinor: true,
        merchant: { select: { id: true, name: true } },
        items: {
          select: {
            categoryId: true,
            totalPriceMinor: true,
            category: { select: { slug: true } },
          },
        },
      },
    })

    return rows.flatMap((row) => {
      if (!row.purchasedAt || row.totalMinor === null) return []
      return [
        {
          purchasedAt: dateOnly(row.purchasedAt),
          currency: row.currency,
          totalMinor: row.totalMinor,
          merchantId: row.merchant?.id ?? null,
          merchantName: row.merchant?.name ?? null,
          items: row.items.map((item) => ({
            categoryId: item.categoryId,
            slug: item.category?.slug ?? null,
            totalPriceMinor: item.totalPriceMinor,
          })),
        },
      ]
    })
  }
}
