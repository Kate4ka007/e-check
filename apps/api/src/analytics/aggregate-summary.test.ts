import { describe, expect, it } from 'vitest'
import { buildTimeline, categoryBreakdown, summarize, type AnalyticsReceipt } from './aggregate'

function receipt(
  partial: Partial<AnalyticsReceipt> & Pick<AnalyticsReceipt, 'totalMinor'>,
): AnalyticsReceipt {
  return { purchasedAt: '2026-08-02', currency: 'BYN', items: [], ...partial }
}

describe('summarize', () => {
  it('returns zeros for no receipts', () => {
    expect(summarize([])).toEqual({ totalMinor: 0, receiptCount: 0, averageReceiptMinor: 0 })
  })

  it('rounds the average receipt', () => {
    expect(summarize([receipt({ totalMinor: 100 }), receipt({ totalMinor: 101 })])).toEqual({
      totalMinor: 201,
      receiptCount: 2,
      averageReceiptMinor: 101,
    })
  })
})

describe('categoryBreakdown ordering', () => {
  it('counts items without a category as uncategorized', () => {
    const result = categoryBreakdown([
      receipt({
        totalMinor: 500,
        items: [{ categoryId: null, slug: null, totalPriceMinor: 500 }],
      }),
    ])
    expect(result.items).toEqual([
      { categoryId: null, slug: 'uncategorized', amountMinor: 500, share: 1 },
    ])
  })

  it('sorts by amount and drops zero buckets', () => {
    const result = categoryBreakdown([
      receipt({
        totalMinor: 1100,
        items: [
          { categoryId: 't', slug: 'transport', totalPriceMinor: 300 },
          { categoryId: 'g', slug: 'groceries', totalPriceMinor: 600 },
          { categoryId: 'h', slug: 'health', totalPriceMinor: 200 },
          { categoryId: 'd', slug: 'other', totalPriceMinor: -200 },
          { categoryId: 'd', slug: 'other', totalPriceMinor: 200 },
        ],
      }),
    ])
    expect(result.items.map((item) => item.slug)).toEqual(['groceries', 'transport', 'health'])
    expect(result.items[0]?.share).toBeCloseTo(600 / 1100)
  })

  it('uses a zero share when the total is zero', () => {
    const result = categoryBreakdown([
      receipt({
        totalMinor: 0,
        items: [
          { categoryId: 'g', slug: 'groceries', totalPriceMinor: 100 },
          { categoryId: 'd', slug: 'other', totalPriceMinor: -100 },
        ],
      }),
    ])
    expect(result.items.every((item) => item.share === 0)).toBe(true)
  })
})

describe('buildTimeline buckets', () => {
  const receipts = [
    receipt({ purchasedAt: '2026-08-02', totalMinor: 100 }),
    receipt({ purchasedAt: '2026-08-03', totalMinor: 200 }),
    receipt({ purchasedAt: '2026-08-10', totalMinor: 400 }),
    receipt({ purchasedAt: '2026-09-01', totalMinor: 800 }),
  ]

  it('groups by week starting on Monday', () => {
    expect(buildTimeline(receipts, { from: '2026-08-01', to: '2026-08-12' }, 'week')).toEqual([
      { date: '2026-07-27', amountMinor: 100, receiptCount: 1 },
      { date: '2026-08-03', amountMinor: 200, receiptCount: 1 },
      { date: '2026-08-10', amountMinor: 400, receiptCount: 1 },
    ])
  })

  it('groups by month across a year boundary', () => {
    expect(
      buildTimeline(
        [receipt({ purchasedAt: '2026-01-15', totalMinor: 700 })],
        { from: '2025-12-15', to: '2026-01-20' },
        'month',
      ),
    ).toEqual([
      { date: '2025-12-01', amountMinor: 0, receiptCount: 0 },
      { date: '2026-01-01', amountMinor: 700, receiptCount: 1 },
    ])
  })

  it('ignores receipts outside the range', () => {
    const points = buildTimeline(receipts, { from: '2026-08-01', to: '2026-08-31' }, 'month')
    expect(points).toEqual([{ date: '2026-08-01', amountMinor: 700, receiptCount: 3 }])
  })
})
