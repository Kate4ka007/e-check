import { describe, expect, it } from 'vitest'
import {
  DateOnlySchema,
  QuantitySchema,
  ReceiptItemInputSchema,
  ReceiptPatchSchema,
  TimeOnlySchema,
} from './receipt.js'

describe('DateOnlySchema', () => {
  it('accepts YYYY-MM-DD', () => {
    expect(DateOnlySchema.safeParse('2026-09-02').success).toBe(true)
  })

  it('rejects other formats', () => {
    for (const value of ['2026-9-2', '02.09.2026', '2026-09-02T10:00', '']) {
      expect(DateOnlySchema.safeParse(value).success).toBe(false)
    }
  })
})

describe('TimeOnlySchema', () => {
  it('accepts HH:MM and rejects other formats', () => {
    expect(TimeOnlySchema.safeParse('23:59').success).toBe(true)
    expect(TimeOnlySchema.safeParse('9:00').success).toBe(false)
    expect(TimeOnlySchema.safeParse('21:44:10').success).toBe(false)
  })
})

describe('QuantitySchema', () => {
  it('accepts up to three decimals with dot or comma', () => {
    expect(QuantitySchema.safeParse('2').success).toBe(true)
    expect(QuantitySchema.safeParse('0.532').success).toBe(true)
    expect(QuantitySchema.safeParse('1,5').success).toBe(true)
  })

  it('rejects more than three decimals and negative values', () => {
    expect(QuantitySchema.safeParse('0.5321').success).toBe(false)
    expect(QuantitySchema.safeParse('-1').success).toBe(false)
  })
})

const item = {
  name: 'Молоко',
  lineType: 'ITEM',
  quantity: '1',
  unit: 'PCS',
  unitPriceMinor: 320,
  totalPriceMinor: 320,
  categoryId: 'groceries',
}

describe('ReceiptPatchSchema', () => {
  it('accepts an empty patch and explicit nulls', () => {
    expect(ReceiptPatchSchema.safeParse({}).success).toBe(true)
    expect(ReceiptPatchSchema.safeParse({ merchantName: null, totalMinor: null }).success).toBe(
      true,
    )
  })

  it('rejects an empty merchant name and fractional money', () => {
    expect(ReceiptPatchSchema.safeParse({ merchantName: '' }).success).toBe(false)
    expect(ReceiptPatchSchema.safeParse({ totalMinor: 10.5 }).success).toBe(false)
  })

  it('limits the note length and the number of items', () => {
    expect(ReceiptPatchSchema.safeParse({ note: 'x'.repeat(2001) }).success).toBe(false)
    expect(ReceiptPatchSchema.safeParse({ items: Array(201).fill(item) }).success).toBe(false)
    expect(ReceiptPatchSchema.safeParse({ items: Array(200).fill(item) }).success).toBe(true)
  })
})

describe('ReceiptItemInputSchema', () => {
  it('accepts items with a UUID id or without an id and rejects non-UUID ids', () => {
    expect(ReceiptItemInputSchema.safeParse(item).success).toBe(true)
    expect(
      ReceiptItemInputSchema.safeParse({
        ...item,
        id: '00000000-0000-4000-8000-000000000001',
      }).success,
    ).toBe(true)
    expect(ReceiptItemInputSchema.safeParse({ ...item, id: 'not-a-uuid' }).success).toBe(false)
  })

  it('rejects an empty name and unknown units', () => {
    expect(ReceiptItemInputSchema.safeParse({ ...item, name: '' }).success).toBe(false)
    expect(ReceiptItemInputSchema.safeParse({ ...item, unit: 'BOX' }).success).toBe(false)
  })
})
