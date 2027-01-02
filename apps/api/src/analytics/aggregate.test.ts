import { describe, expect, it } from 'vitest'
import {
  buildTimeline,
  categoryBreakdown,
  changePercent,
  excludedCurrencies,
  merchantBreakdown,
  type AnalyticsReceipt,
} from './aggregate'
import { monthRange, previousRange, resolveRange, todayInTimeZone } from './period'

function receipt(
  partial: Partial<AnalyticsReceipt> & Pick<AnalyticsReceipt, 'totalMinor'>,
): AnalyticsReceipt {
  return {
    purchasedAt: '2026-08-02',
    currency: 'BYN',
    items: [],
    ...partial,
  }
}

describe('categoryBreakdown', () => {
  it('puts the gap between items and the receipt total into uncategorized', () => {
    const result = categoryBreakdown([
      receipt({
        totalMinor: 1000,
        items: [
          { categoryId: 'g', slug: 'groceries', totalPriceMinor: 600 },
          { categoryId: 'r', slug: 'restaurants', totalPriceMinor: 300 },
        ],
      }),
      receipt({
        totalMinor: 800,
        items: [{ categoryId: 'g', slug: 'groceries', totalPriceMinor: 1000 }],
      }),
      receipt({ totalMinor: 500, items: [] }),
    ])

    const sum = result.items.reduce((total, item) => total + item.amountMinor, 0)
    expect(sum).toBe(result.totalMinor)
    expect(result.totalMinor).toBe(2300)
    expect(result.items.find((item) => item.slug === 'uncategorized')?.amountMinor).toBe(400)
    expect(result.items.find((item) => item.slug === 'groceries')?.amountMinor).toBe(1600)
  })

  it('keeps a receipt-level discount as a negative uncategorized amount', () => {
    const result = categoryBreakdown([
      receipt({
        totalMinor: 700,
        items: [{ categoryId: 'g', slug: 'groceries', totalPriceMinor: 900 }],
      }),
    ])

    expect(result.items.find((item) => item.slug === 'uncategorized')?.amountMinor).toBe(-200)
    expect(result.items.reduce((total, item) => total + item.amountMinor, 0)).toBe(700)
  })
})

describe('timeline', () => {
  it('returns a zero for a day without receipts', () => {
    const points = buildTimeline(
      [receipt({ purchasedAt: '2026-08-02', totalMinor: 1250 })],
      { from: '2026-08-01', to: '2026-08-03' },
      'day',
    )

    expect(points).toEqual([
      { date: '2026-08-01', amountMinor: 0, receiptCount: 0 },
      { date: '2026-08-02', amountMinor: 1250, receiptCount: 1 },
      { date: '2026-08-03', amountMinor: 0, receiptCount: 0 },
    ])
  })
})

describe('changePercent', () => {
  it('returns null when the previous period has no spend', () => {
    expect(changePercent(100, 0)).toBeNull()
  })

  it('rounds to one decimal', () => {
    expect(changePercent(48350, 51200)).toBe(-5.6)
  })
})

describe('excludedCurrencies', () => {
  it('does not fold other currencies into the base total', () => {
    expect(
      excludedCurrencies(
        [
          receipt({ totalMinor: 100, currency: 'BYN' }),
          receipt({ totalMinor: 50, currency: 'PLN' }),
          receipt({ totalMinor: 20, currency: 'PLN' }),
        ],
        'BYN',
      ),
    ).toEqual([{ currency: 'PLN', receiptCount: 2 }])
  })
})

describe('period', () => {
  it('uses the calendar date in the user timezone', () => {
    expect(todayInTimeZone('Europe/Minsk', new Date('2026-03-31T21:30:00.000Z'))).toBe('2026-04-01')
  })

  it('compares a month with the previous calendar month', () => {
    const resolved = resolveRange(
      'Europe/Minsk',
      { period: 'month' },
      new Date('2026-03-31T21:30:00.000Z'),
    )
    expect(resolved.range).toEqual({ from: '2026-04-01', to: '2026-04-30' })
    expect(previousRange(resolved)).toEqual(monthRange('2026-04-01', -1))
    expect(previousRange(resolved)).toEqual({ from: '2026-03-01', to: '2026-03-31' })
  })
})
describe('merchantBreakdown', () => {
  it('omits zero groups and returns zero shares when the total is zero', () => {
    const result = merchantBreakdown([
      { ...receipt({ totalMinor: 300 }), merchantId: 'a', merchantName: 'A' },
      { ...receipt({ totalMinor: -300 }), merchantId: 'b', merchantName: 'B' },
      { ...receipt({ totalMinor: 0 }), merchantId: null, merchantName: null },
    ])
    expect(result).toEqual({
      totalMinor: 0,
      items: [
        { merchantId: 'a', name: 'A', amountMinor: 300, share: 0 },
        { merchantId: 'b', name: 'B', amountMinor: -300, share: 0 },
      ],
    })
  })

  it('returns all merchants without a limit', () => {
    const result = merchantBreakdown(
      Array.from({ length: 51 }, (_, index) => ({
        ...receipt({ totalMinor: 100 }),
        merchantId: String(index),
        merchantName: 'Store ' + index,
      })),
    )
    expect(result.items).toHaveLength(51)
    expect(result.items[0]!.share).toBe(1 / 51)
  })
})
