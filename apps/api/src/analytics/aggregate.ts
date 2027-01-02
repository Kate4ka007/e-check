import { UNCATEGORIZED_SLUG, type AnalyticsGranularity } from '@receipt-tracker/contracts'
import { addDays, type DateRange } from './period'

export type AnalyticsItem = {
  categoryId: string | null
  slug: string | null
  totalPriceMinor: number
}

export type AnalyticsReceipt = {
  purchasedAt: string
  currency: string
  totalMinor: number
  merchantId?: string | null
  merchantName?: string | null
  items: AnalyticsItem[]
}

export type AnalyticsMerchantReceipt = AnalyticsReceipt & {
  merchantId: string | null
  merchantName: string | null
}

type CategoryBucket = {
  categoryId: string | null
  slug: string
  amountMinor: number
}

function addAmount(
  buckets: Map<string, CategoryBucket>,
  key: string,
  categoryId: string | null,
  slug: string,
  amountMinor: number,
) {
  const current = buckets.get(key)
  if (current) {
    current.amountMinor += amountMinor
    return
  }
  buckets.set(key, { categoryId, slug, amountMinor })
}

export function categoryBreakdown(receipts: AnalyticsReceipt[]) {
  const buckets = new Map<string, CategoryBucket>()
  let totalMinor = 0

  for (const receipt of receipts) {
    totalMinor += receipt.totalMinor
    let itemSum = 0

    for (const item of receipt.items) {
      itemSum += item.totalPriceMinor
      if (item.categoryId) {
        addAmount(
          buckets,
          item.categoryId,
          item.categoryId,
          item.slug ?? 'other',
          item.totalPriceMinor,
        )
      } else {
        addAmount(buckets, UNCATEGORIZED_SLUG, null, UNCATEGORIZED_SLUG, item.totalPriceMinor)
      }
    }

    const remainder = receipt.totalMinor - itemSum
    if (remainder !== 0) {
      addAmount(buckets, UNCATEGORIZED_SLUG, null, UNCATEGORIZED_SLUG, remainder)
    }
  }

  const items = [...buckets.values()]
    .filter((item) => item.amountMinor !== 0)
    .sort((a, b) => b.amountMinor - a.amountMinor || a.slug.localeCompare(b.slug))
    .map((item) => ({
      ...item,
      share: totalMinor === 0 ? 0 : item.amountMinor / totalMinor,
    }))

  return { totalMinor, items }
}

type MerchantBucket = {
  merchantId: string | null
  name: string | null
  amountMinor: number
}

export function merchantBreakdown(receipts: AnalyticsMerchantReceipt[]) {
  const buckets = new Map<string | null, MerchantBucket>()
  let totalMinor = 0

  for (const receipt of receipts) {
    totalMinor += receipt.totalMinor
    const current = buckets.get(receipt.merchantId)
    if (current) {
      current.amountMinor += receipt.totalMinor
      continue
    }
    buckets.set(receipt.merchantId, {
      merchantId: receipt.merchantId,
      name: receipt.merchantName,
      amountMinor: receipt.totalMinor,
    })
  }

  const items = [...buckets.values()]
    .filter((item) => item.amountMinor !== 0)
    .sort((a, b) => {
      if (a.amountMinor !== b.amountMinor) return b.amountMinor - a.amountMinor
      if (a.name === null) return b.name === null ? 0 : 1
      if (b.name === null) return -1
      return a.name.localeCompare(b.name)
    })
    .map((item) => ({
      ...item,
      share: totalMinor === 0 ? 0 : item.amountMinor / totalMinor,
    }))

  return { totalMinor, items }
}

export function summarize(receipts: AnalyticsReceipt[]) {
  const totalMinor = receipts.reduce((sum, receipt) => sum + receipt.totalMinor, 0)
  const receiptCount = receipts.length
  const averageReceiptMinor = receiptCount === 0 ? 0 : Math.round(totalMinor / receiptCount)
  return { totalMinor, receiptCount, averageReceiptMinor }
}

export function changePercent(current: number, previous: number): number | null {
  if (previous === 0) return null
  return Math.round(((current - previous) * 1000) / previous) / 10
}

export function excludedCurrencies(receipts: AnalyticsReceipt[], baseCurrency: string) {
  const counts = new Map<string, number>()
  for (const receipt of receipts) {
    if (receipt.currency === baseCurrency) continue
    counts.set(receipt.currency, (counts.get(receipt.currency) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([currency, receiptCount]) => ({ currency, receiptCount }))
    .sort((a, b) => a.currency.localeCompare(b.currency))
}

function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`
}

function bucketKey(iso: string, granularity: AnalyticsGranularity): string {
  if (granularity === 'day') return iso
  if (granularity === 'month') return monthStart(iso)
  const [year, month, day] = iso.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const mondayOffset = weekday === 0 ? 6 : weekday - 1
  return addDays(iso, -mondayOffset)
}

function bucketStarts(range: DateRange, granularity: AnalyticsGranularity): string[] {
  const keys: string[] = []
  if (granularity === 'day') {
    for (let date = range.from; date <= range.to; date = addDays(date, 1)) keys.push(date)
    return keys
  }
  if (granularity === 'week') {
    for (let date = bucketKey(range.from, 'week'); date <= range.to; date = addDays(date, 7)) {
      keys.push(date)
    }
    return keys
  }
  let date = monthStart(range.from)
  const end = monthStart(range.to)
  while (date <= end) {
    keys.push(date)
    const [year, month] = date.split('-').map(Number)
    const next = new Date(Date.UTC(year, month, 1))
    date = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-01`
  }
  return keys
}

export function buildTimeline(
  receipts: AnalyticsReceipt[],
  range: DateRange,
  granularity: AnalyticsGranularity,
) {
  const keys = bucketStarts(range, granularity)
  const points = new Map(keys.map((date) => [date, { amountMinor: 0, receiptCount: 0 }]))

  for (const receipt of receipts) {
    const key = bucketKey(receipt.purchasedAt, granularity)
    const point = points.get(key)
    if (!point) continue
    point.amountMinor += receipt.totalMinor
    point.receiptCount += 1
  }

  return keys.map((date) => ({ date, ...points.get(date)! }))
}
