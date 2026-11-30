import { Injectable } from '@nestjs/common'
import {
  ApiError,
  BUDGET_SLUGS,
  budgetUsage,
  calendarPeriodOf,
  prorateBudgetLimit,
  type AdvancedBudget,
  type AdvancedBudgetInput,
  type AdvancedBudgetList,
  type AdvancedBudgetPeriod,
  type AdvancedBudgetScope,
  type BudgetAlert,
  type BudgetAlertDismiss,
  type BudgetAlertList,
  type BudgetSettings,
  type BudgetSlug,
  type KnownStoreList,
} from '@receipt-tracker/contracts'
import type {
  AdvancedBudget as AdvancedBudgetRow,
  AdvancedBudgetPeriod as DbPeriod,
  AdvancedBudgetScope as DbScope,
} from '../generated/prisma'
import { todayInTimeZone, type DateRange } from '../analytics/period'
import { PrismaService } from '../prisma/prisma.service'
import { budgetPeriodRange, previousBudgetPeriodRange } from './advanced-budget-period'
import { budgetRollover, budgetSpent, type BudgetReceipt } from './advanced-budget-spending'

const SCOPE_TO_DB: Record<AdvancedBudgetScope, DbScope> = {
  categories: 'CATEGORIES',
  total: 'TOTAL',
  store: 'STORE',
}

const PERIOD_TO_DB: Record<AdvancedBudgetPeriod, DbPeriod> = {
  week: 'WEEK',
  month: 'MONTH',
  quarter: 'QUARTER',
  year: 'YEAR',
}

const SLUG_SET = new Set<string>(BUDGET_SLUGS)

function dateForDb(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`)
}

function toBudget(row: AdvancedBudgetRow): AdvancedBudget {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope.toLowerCase() as AdvancedBudgetScope,
    period: row.period.toLowerCase() as AdvancedBudgetPeriod,
    limitMinor: row.limitMinor,
    currency: row.currency,
    rollover: row.rollover,
    warningPercent: row.warningPercent,
    categories: row.categorySlugs.filter((slug): slug is BudgetSlug => SLUG_SET.has(slug)),
    store: row.storeName,
    storeMatch: row.storeExact ? 'exact' : 'contains',
  }
}

function dateOnly(value: Date): string {
  return value.toISOString().slice(0, 10)
}

@Injectable()
export class AdvancedBudgetsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, range?: DateRange): Promise<AdvancedBudgetList> {
    const user = await this.currentUser(userId)
    const rows = await this.prisma.advancedBudget.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    })
    const reportPeriod = range ? calendarPeriodOf(range.from, range.to) : null
    const today = todayInTimeZone(user.timezone)
    const budgets = rows.map((row) => {
      const budget = toBudget(row)
      const matchesPeriod = !range || budget.period === reportPeriod
      const period = range ?? budgetPeriodRange(budget.period, today)
      const previous = matchesPeriod ? previousBudgetPeriodRange(budget.period, period) : period
      const createdOn = todayInTimeZone(user.timezone, row.createdAt)
      return { budget, period, previous, createdOn, matchesPeriod }
    })

    const receipts = budgets.length
      ? await this.loadReceipts(userId, {
          from: budgets.map((item) => item.previous.from).sort()[0]!,
          to: budgets
            .map((item) => item.period.to)
            .sort()
            .at(-1)!,
        })
      : []

    return {
      currency: user.baseCurrency,
      reportPeriod,
      items: budgets.map(({ budget, period, previous, createdOn, matchesPeriod }) => {
        const spentMinor = budgetSpent(budget, receipts, period)
        if (!matchesPeriod) {
          return {
            budget,
            period,
            spentMinor,
            rolloverMinor: 0,
            effectiveLimitMinor: prorateBudgetLimit(
              budget.limitMinor,
              budget.period,
              period.from,
              period.to,
            ),
            matchesPeriod,
          }
        }
        const rolloverMinor = budgetRollover(
          budget,
          createdOn,
          previous,
          budgetSpent(budget, receipts, previous),
        )
        return {
          budget,
          period,
          spentMinor,
          rolloverMinor,
          effectiveLimitMinor: budget.limitMinor + rolloverMinor,
          matchesPeriod,
        }
      }),
    }
  }

  async alerts(userId: string): Promise<BudgetAlertList> {
    const { items } = await this.list(userId)
    const candidates: BudgetAlert[] = items.flatMap((item) => {
      const usage = budgetUsage(
        item.spentMinor,
        item.effectiveLimitMinor,
        item.budget.warningPercent,
      )
      if (usage.level === 'ok') return []
      return [
        {
          budgetId: item.budget.id,
          name: item.budget.name,
          scope: item.budget.scope,
          categories: item.budget.categories,
          store: item.budget.store,
          level: usage.level,
          period: item.period,
          percent: usage.percent,
          spentMinor: item.spentMinor,
          limitMinor: item.effectiveLimitMinor,
          currency: item.budget.currency,
        },
      ]
    })
    if (!candidates.length) return { items: [] }

    const dismissed = await this.prisma.advancedBudgetAlert.findMany({
      where: { userId, budgetId: { in: candidates.map((item) => item.budgetId) } },
      select: { budgetId: true, periodFrom: true, level: true },
    })
    const keys = new Set(
      dismissed.map(
        (row) => `${row.budgetId}:${dateOnly(row.periodFrom)}:${row.level.toLowerCase()}`,
      ),
    )
    return {
      items: candidates.filter(
        (item) => !keys.has(`${item.budgetId}:${item.period.from}:${item.level}`),
      ),
    }
  }

  async dismissAlert(userId: string, input: BudgetAlertDismiss): Promise<void> {
    await this.findOwned(userId, input.budgetId)
    const level = input.level === 'over' ? 'OVER' : 'WARNING'
    const periodFrom = dateForDb(input.periodFrom)
    await this.prisma.advancedBudgetAlert.upsert({
      where: { budgetId_periodFrom_level: { budgetId: input.budgetId, periodFrom, level } },
      create: { userId, budgetId: input.budgetId, periodFrom, level },
      update: {},
    })
  }

  async settings(userId: string): Promise<BudgetSettings> {
    const row = await this.prisma.userSettings.findUnique({ where: { userId } })
    return { view: row?.budgetView === 'DETAILED' ? 'detailed' : 'compact' }
  }

  async saveSettings(userId: string, input: BudgetSettings): Promise<BudgetSettings> {
    await this.currentUser(userId)
    const budgetView = input.view === 'detailed' ? 'DETAILED' : 'COMPACT'
    await this.prisma.userSettings.upsert({
      where: { userId },
      create: { userId, budgetView },
      update: { budgetView },
    })
    return { view: input.view }
  }

  async create(userId: string, input: AdvancedBudgetInput): Promise<AdvancedBudget> {
    const user = await this.currentUser(userId)
    const row = await this.prisma.advancedBudget.create({
      data: { userId, currency: user.baseCurrency, ...this.toData(input) },
    })
    return toBudget(row)
  }

  async update(userId: string, id: string, input: AdvancedBudgetInput): Promise<AdvancedBudget> {
    const user = await this.currentUser(userId)
    await this.findOwned(userId, id)
    const row = await this.prisma.advancedBudget.update({
      where: { id },
      data: { currency: user.baseCurrency, ...this.toData(input) },
    })
    return toBudget(row)
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.prisma.advancedBudget.deleteMany({ where: { id, userId } })
  }

  async stores(userId: string): Promise<KnownStoreList> {
    const merchants = await this.prisma.merchant.findMany({
      where: { userId, deletedAt: null },
      select: {
        name: true,
        _count: {
          select: {
            receipts: { where: { deletedAt: null, status: { in: ['CONFIRMED', 'ARCHIVED'] } } },
          },
        },
      },
    })
    return {
      items: merchants
        .map((merchant) => ({ name: merchant.name, receiptCount: merchant._count.receipts }))
        .sort((a, b) => b.receiptCount - a.receiptCount || a.name.localeCompare(b.name))
        .slice(0, 50),
    }
  }

  private toData(input: AdvancedBudgetInput) {
    return {
      name: input.name,
      scope: SCOPE_TO_DB[input.scope],
      period: PERIOD_TO_DB[input.period],
      limitMinor: input.limitMinor,
      rollover: input.rollover,
      warningPercent: input.warningPercent,
      categorySlugs: input.scope === 'categories' ? input.categories : [],
      storeName: input.scope === 'store' ? input.store : null,
      storeExact: input.scope === 'store' && input.storeMatch === 'exact',
    }
  }

  private async findOwned(userId: string, id: string) {
    const row = await this.prisma.advancedBudget.findFirst({
      where: { id, userId },
      select: { id: true },
    })
    if (!row) {
      throw new ApiError('NOT_FOUND', 'Budget not found', 404)
    }
    return row
  }

  private async currentUser(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { baseCurrency: true, timezone: true },
    })
    if (!user) {
      throw new ApiError('AUTH_UNAUTHENTICATED', 'Authentication required', 401)
    }
    return user
  }

  private async loadReceipts(userId: string, range: DateRange): Promise<BudgetReceipt[]> {
    const rows = await this.prisma.receipt.findMany({
      where: {
        userId,
        deletedAt: null,
        status: { in: ['CONFIRMED', 'ARCHIVED'] },
        totalMinor: { not: null },
        purchasedAt: { gte: dateForDb(range.from), lte: dateForDb(range.to) },
      },
      select: {
        purchasedAt: true,
        currency: true,
        totalMinor: true,
        merchant: { select: { normalizedName: true } },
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
          purchasedAt: row.purchasedAt.toISOString().slice(0, 10),
          currency: row.currency,
          totalMinor: row.totalMinor,
          merchant: row.merchant?.normalizedName ?? null,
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
