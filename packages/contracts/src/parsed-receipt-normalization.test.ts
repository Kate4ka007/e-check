import { describe, expect, it } from 'vitest'
import { ParsedReceiptSchema, normalizeMoney } from './parsed-receipt.js'

const base = {
  merchantName: null,
  purchasedAt: null,
  purchasedTime: null,
  currency: null,
  items: [],
  subtotal: null,
  taxTotal: null,
  discountTotal: null,
  total: null,
}

function parseItem(overrides: Record<string, unknown>) {
  const result = ParsedReceiptSchema.parse({
    ...base,
    items: [
      {
        name: 'Товар',
        lineType: 'ITEM',
        quantity: '1',
        unit: 'PCS',
        categorySlug: 'groceries',
        unitPrice: null,
        totalPrice: '1',
        ...overrides,
      },
    ],
  })
  return result.items[0]!
}

describe('normalizeMoney', () => {
  it('turns empty values and the string null into null', () => {
    expect(normalizeMoney(null)).toBeNull()
    expect(normalizeMoney(undefined)).toBeNull()
    expect(normalizeMoney('')).toBeNull()
    expect(normalizeMoney(' NULL ')).toBeNull()
  })

  it('rounds numbers to three decimals', () => {
    expect(normalizeMoney(1.23456)).toBe('1.235')
    expect(normalizeMoney(0)).toBe('0')
    expect(normalizeMoney(Number.NaN)).toBeNull()
  })

  it('normalizes spaces, commas and the unicode minus', () => {
    expect(normalizeMoney('1 234,50')).toBe('1234.5')
    expect(normalizeMoney('-2,5')).toBe('-2.5')
    expect(normalizeMoney('−2,5')).toBe('-2.5')
  })

  it('leaves text without digits unchanged', () => {
    expect(normalizeMoney('abc')).toBe('abc')
  })
})

describe('ParsedReceiptSchema dates and times', () => {
  it('pads ISO dates and drops the time part', () => {
    expect(ParsedReceiptSchema.parse({ ...base, purchasedAt: '2026-9-2' }).purchasedAt).toBe(
      '2026-09-02',
    )
    expect(
      ParsedReceiptSchema.parse({ ...base, purchasedAt: '2026-09-02T10:00:00' }).purchasedAt,
    ).toBe('2026-09-02')
  })

  it('converts unambiguous day-first dates', () => {
    expect(ParsedReceiptSchema.parse({ ...base, purchasedAt: '13.09.2026' }).purchasedAt).toBe(
      '2026-09-13',
    )
    expect(ParsedReceiptSchema.parse({ ...base, purchasedAt: '31/12/2025' }).purchasedAt).toBe(
      '2025-12-31',
    )
  })

  it('rejects ambiguous day-first dates', () => {
    expect(ParsedReceiptSchema.safeParse({ ...base, purchasedAt: '02.09.2026' }).success).toBe(
      false,
    )
  })

  it('turns blank dates into null', () => {
    expect(ParsedReceiptSchema.parse({ ...base, purchasedAt: '  ' }).purchasedAt).toBeNull()
  })

  it('pads hours and drops seconds', () => {
    expect(ParsedReceiptSchema.parse({ ...base, purchasedTime: '9:05' }).purchasedTime).toBe(
      '09:05',
    )
    expect(ParsedReceiptSchema.parse({ ...base, purchasedTime: '21:44:10' }).purchasedTime).toBe(
      '21:44',
    )
    expect(ParsedReceiptSchema.safeParse({ ...base, purchasedTime: 'abc' }).success).toBe(false)
  })
})

describe('ParsedReceiptSchema currency and items', () => {
  it('uppercases and trims the currency', () => {
    expect(ParsedReceiptSchema.parse({ ...base, currency: ' byn ' }).currency).toBe('BYN')
    expect(ParsedReceiptSchema.parse({ ...base, currency: '' }).currency).toBeNull()
    expect(ParsedReceiptSchema.safeParse({ ...base, currency: 'BYNR' }).success).toBe(false)
  })

  it('normalizes quantities from the model', () => {
    expect(parseItem({ quantity: '1.0000' }).quantity).toBe('1')
    expect(parseItem({ quantity: '2 шт' }).quantity).toBe('2')
    expect(parseItem({ quantity: 0.532 }).quantity).toBe('0.532')
    expect(parseItem({ quantity: null }).quantity).toBeNull()
  })

  it('rejects unknown categories and line types', () => {
    expect(() => parseItem({ categorySlug: 'unknown' })).toThrow()
    expect(() => parseItem({ lineType: 'TIP' })).toThrow()
  })

  it('limits the receipt to 200 items', () => {
    const item = parseItem({})
    expect(ParsedReceiptSchema.safeParse({ ...base, items: Array(201).fill(item) }).success).toBe(
      false,
    )
  })
})
