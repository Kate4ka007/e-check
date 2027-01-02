import type {
  AdvancedBudget,
  AnalyticsByMerchant,
  AnalyticsOverview,
  BudgetSlug,
} from '@receipt-tracker/contracts'

function eachDay(from: string, to: string): string[] {
  const dates: string[] = []
  const cursor = new Date(`${from}T00:00:00.000Z`)
  const end = new Date(`${to}T00:00:00.000Z`)
  while (cursor.getTime() <= end.getTime()) {
    dates.push(cursor.toISOString().slice(0, 10))
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return dates
}

const DAY_TOTALS: Record<number, number> = {
  2: 4280,
  3: 1860,
  7: 9120,
  8: 640,
  12: 5340,
  15: 2100,
  18: 3890,
  21: 7420,
  26: 2140,
}

const CATEGORIES = [
  { categoryId: 'groceries', slug: 'groceries', amountMinor: 14820 },
  { categoryId: 'restaurants', slug: 'restaurants', amountMinor: 7420 },
  { categoryId: 'household', slug: 'household', amountMinor: 5340 },
  { categoryId: 'transport', slug: 'transport', amountMinor: 3890 },
  { categoryId: 'uncategorized', slug: 'uncategorized', amountMinor: 3220 },
  { categoryId: 'health', slug: 'health', amountMinor: 2100 },
]

function spreadTotals(dates: string[]) {
  const totals = Object.values(DAY_TOTALS)
  const amounts = dates.map(() => 0)
  const counts = dates.map(() => 0)
  totals.forEach((amount, index) => {
    const slot = Math.min(dates.length - 1, Math.floor((index * dates.length) / totals.length))
    amounts[slot] = (amounts[slot] ?? 0) + amount
    counts[slot] = (counts[slot] ?? 0) + 1
  })
  return dates.map((date, index) => ({
    date,
    amountMinor: amounts[index] ?? 0,
    receiptCount: counts[index] ?? 0,
  }))
}

export function sampleMonthAnalytics(
  period: { from: string; to: string },
  currency: string,
  dates?: string[],
): AnalyticsOverview {
  const days = eachDay(period.from, period.to)
  const wholeMonth = period.from.endsWith('-01') && days.length >= 28 && days.length <= 31
  const points = !wholeMonth
    ? spreadTotals(dates && dates.length > 0 ? dates : days)
    : days.map((date) => {
        const amountMinor = DAY_TOTALS[Number(date.slice(8, 10))] ?? 0
        return { date, amountMinor, receiptCount: amountMinor === 0 ? 0 : 1 }
      })
  const totalMinor = CATEGORIES.reduce((sum, item) => sum + item.amountMinor, 0)
  const receiptCount = points.reduce((sum, point) => sum + point.receiptCount, 0)

  return {
    summary: {
      period,
      currency,
      totalMinor,
      receiptCount,
      averageReceiptMinor: Math.round(totalMinor / receiptCount),
      previousPeriod: { totalMinor: 41200, changePercent: -10.7 },
      excludedCurrencies: [],
    },
    byCategory: {
      currency,
      totalMinor,
      items: CATEGORIES.map((item) => ({ ...item, share: item.amountMinor / totalMinor })),
    },
    timeline: { currency, points },
  }
}

const MERCHANTS = [
  { merchantId: 'sample-grocery', name: 'Продуктовый магазин', amountMinor: 19800 },
  { merchantId: 'sample-cafe', name: 'Кафе', amountMinor: 11000 },
  { merchantId: 'sample-pharmacy', name: 'Аптека', amountMinor: 5990 },
]

export function sampleMerchantAnalytics(currency: string): AnalyticsByMerchant {
  const totalMinor = MERCHANTS.reduce((sum, item) => sum + item.amountMinor, 0)
  return {
    currency,
    totalMinor,
    items: MERCHANTS.map((item) => ({ ...item, share: item.amountMinor / totalMinor })),
    excludedCurrencies: [],
  }
}

const SAMPLE_LIMITS: [BudgetSlug, number][] = [
  ['groceries', 20000],
  ['restaurants', 6000],
  ['household', 8000],
  ['transport', 10000],
  ['health', 2500],
]

export function sampleBudgets(currency: string): AdvancedBudget[] {
  return SAMPLE_LIMITS.map(([slug, limitMinor]) => ({
    id: `sample-${slug}`,
    name: '',
    scope: 'categories',
    period: 'month',
    limitMinor,
    currency,
    rollover: false,
    warningPercent: 80,
    categories: [slug],
    store: null,
    storeMatch: 'contains',
  }))
}
