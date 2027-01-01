import { describe, expect, it, vi } from 'vitest'
import type { ParsedReceipt } from '@receipt-tracker/contracts'
import type { PrismaClient } from '../generated/prisma'
import { ReceiptNormalizer } from './receipt-normalizer'

function createPrisma(existingMerchant: { id: string } | null = null) {
  return {
    category: {
      findMany: vi.fn(async () => [
        { id: 'cat-groceries', slug: 'groceries' },
        { id: 'cat-other', slug: 'other' },
      ]),
    },
    merchant: {
      findFirst: vi.fn(async () => existingMerchant),
      create: vi.fn(async () => ({ id: 'merchant-new' })),
    },
  }
}

function parsed(overrides: Partial<ParsedReceipt> = {}): ParsedReceipt {
  return {
    merchantName: '  EUROOPT Market ',
    purchasedAt: '2026-09-02',
    purchasedTime: '21:44',
    currency: 'BYN',
    items: [
      {
        name: 'Молоко',
        lineType: 'ITEM',
        quantity: '2',
        unit: 'PCS',
        unitPrice: '1,60',
        totalPrice: '3,20',
        categorySlug: 'groceries',
      },
      {
        name: 'Скидка',
        lineType: 'DISCOUNT',
        quantity: null,
        unit: 'PCS',
        unitPrice: null,
        totalPrice: '-0,20',
        categorySlug: 'other',
      },
    ],
    subtotal: '3,20',
    taxTotal: null,
    discountTotal: null,
    total: '3,00',
    ...overrides,
  }
}

function normalize(prisma: ReturnType<typeof createPrisma>, receipt: ParsedReceipt) {
  return new ReceiptNormalizer(prisma as unknown as PrismaClient).normalize({
    userId: 'user-1',
    receiptId: 'receipt-1',
    jobId: 'job-1',
    parsed: receipt,
    baseCurrency: 'BYN',
    raw: {},
    storageKey: 'raw/job-1.json',
  })
}

describe('ReceiptNormalizer', () => {
  it('converts printed amounts to minor units and keeps item order', async () => {
    const result = await normalize(createPrisma(), parsed())
    expect(result.totalMinor).toBe(300)
    expect(result.subtotalMinor).toBe(320)
    expect(result.taxTotalMinor).toBeNull()
    expect(result.items.map((item) => item.position)).toEqual([0, 1])
    expect(result.items[0]).toMatchObject({
      quantity: 2,
      unitPriceMinor: 160,
      totalPriceMinor: 320,
      categoryId: 'cat-groceries',
    })
    expect(result.items[1]).toMatchObject({ quantity: 1, totalPriceMinor: -20 })
    expect(result.confidence).toBe('HIGH')
    expect(result.rawResultKey).toBe('raw/job-1.json')
  })

  it('derives the discount total from discount lines', async () => {
    const result = await normalize(createPrisma(), parsed())
    expect(result.discountTotalMinor).toBe(-20)
  })

  it('sums items when the total is missing', async () => {
    const result = await normalize(createPrisma(), parsed({ total: null }))
    expect(result.totalMinor).toBe(300)
  })

  it('falls back to the base currency for an invalid currency', async () => {
    const result = await normalize(createPrisma(), parsed({ currency: 'руб' }))
    expect(result.currency).toBe('BYN')
    const usd = await normalize(createPrisma(), parsed({ currency: 'USD' }))
    expect(usd.currency).toBe('USD')
  })

  it('drops unreasonable purchase dates', async () => {
    const ok = await normalize(createPrisma(), parsed())
    expect(ok.purchasedAt).toEqual(new Date('2026-09-02T12:00:00Z'))
    const future = await normalize(createPrisma(), parsed({ purchasedAt: '2999-01-01' }))
    expect(future.purchasedAt).toBeNull()
  })

  it('reuses an existing merchant found by normalized name', async () => {
    const prisma = createPrisma({ id: 'merchant-existing' })
    const result = await normalize(prisma, parsed())
    expect(result.merchantId).toBe('merchant-existing')
    expect(prisma.merchant.findFirst).toHaveBeenCalledWith({
      where: { userId: 'user-1', normalizedName: 'euroopt market', deletedAt: null },
    })
    expect(prisma.merchant.create).not.toHaveBeenCalled()
  })

  it('creates a merchant when none exists and skips it without a name', async () => {
    const prisma = createPrisma()
    expect((await normalize(prisma, parsed())).merchantId).toBe('merchant-new')
    expect(prisma.merchant.create).toHaveBeenCalledWith({
      data: { userId: 'user-1', name: 'EUROOPT Market', normalizedName: 'euroopt market' },
    })

    const withoutName = createPrisma()
    expect((await normalize(withoutName, parsed({ merchantName: null }))).merchantId).toBeNull()
    expect(withoutName.merchant.findFirst).not.toHaveBeenCalled()
  })
})
