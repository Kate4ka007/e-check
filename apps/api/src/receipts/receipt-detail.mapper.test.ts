import { describe, expect, it } from 'vitest'
import { Prisma } from '../generated/prisma'
import type { ReceiptCategoryResolver } from './receipt-category.resolver'
import { toReceiptDetail } from './receipt-detail.mapper'

const categories = {
  toApiId: (id: string | null | undefined) =>
    id === 'uuid-groceries' ? 'groceries' : (id ?? null),
} as unknown as ReceiptCategoryResolver

function item(position: number, overrides: Record<string, unknown> = {}) {
  return {
    id: 'item-' + position,
    position,
    name: 'Item ' + position,
    lineType: 'ITEM' as const,
    quantity: new Prisma.Decimal('1.000'),
    unit: 'PCS' as const,
    unitPriceMinor: 100,
    totalPriceMinor: 100,
    categoryId: 'uuid-groceries',
    confidence: 'HIGH' as const,
    ...overrides,
  }
}

const receipt = {
  id: 'receipt-1',
  purchasedAt: new Date('2026-09-02T12:00:00Z'),
  purchasedTime: '21:44:00',
  currency: 'BYN',
  subtotalMinor: null,
  taxTotalMinor: null,
  discountTotalMinor: null,
  totalMinor: 300,
  receiptNumber: null,
  note: null,
  status: 'DRAFT' as const,
  processingStatus: 'COMPLETED' as const,
  entryMode: 'SCAN' as const,
  confidence: 'HIGH' as const,
  fieldSources: { totalMinor: 'USER' },
  createdAt: new Date('2026-09-02T18:00:00Z'),
  updatedAt: new Date('2026-09-02T18:05:00Z'),
  confirmedAt: null,
  merchant: { id: 'm1', name: 'Shop' },
  items: [item(2), item(0), item(1)],
}

const urls = { imageUrl: 'https://img', thumbnailUrl: null }

describe('toReceiptDetail', () => {
  it('sorts items by position and numbers them from one', async () => {
    const detail = await toReceiptDetail(receipt, categories, urls)
    expect(detail.items.map((i) => i.id)).toEqual(['item-0', 'item-1', 'item-2'])
    expect(detail.items.map((i) => i.position)).toEqual([1, 2, 3])
  })

  it('formats dates, times and quantities', async () => {
    const detail = await toReceiptDetail(
      {
        ...receipt,
        items: [
          item(0, { quantity: new Prisma.Decimal('0.532') }),
          item(1, { quantity: new Prisma.Decimal('2.500') }),
        ],
      },
      categories,
      urls,
    )
    expect(detail.purchasedAt).toBe('2026-09-02')
    expect(detail.purchasedTime).toBe('21:44')
    expect(detail.items.map((i) => i.quantity)).toEqual(['0.532', '2.5'])
    expect(detail.createdAt).toBe('2026-09-02T18:00:00.000Z')
    expect(detail.confirmedAt).toBeNull()
  })

  it('returns null for missing dates and unparsable times', async () => {
    const detail = await toReceiptDetail(
      { ...receipt, purchasedAt: null, purchasedTime: 'evening' },
      categories,
      urls,
    )
    expect(detail.purchasedAt).toBeNull()
    expect(detail.purchasedTime).toBeNull()
  })

  it('maps system category ids to slugs and validates the sum', async () => {
    const detail = await toReceiptDetail(receipt, categories, urls)
    expect(detail.items[0]?.categoryId).toBe('groceries')
    expect(detail.validation).toEqual({
      itemsSumMinor: 300,
      matchesTotal: true,
      differenceMinor: 0,
    })
    expect(detail.fieldSources).toEqual({ totalMinor: 'USER' })
    expect(detail.imageUrl).toBe('https://img')
  })

  it('returns empty field sources when the stored value is not an object', async () => {
    const detail = await toReceiptDetail({ ...receipt, fieldSources: null }, categories, urls)
    expect(detail.fieldSources).toEqual({})
  })
})
