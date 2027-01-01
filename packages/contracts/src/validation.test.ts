import { describe, expect, it } from 'vitest'
import { SUM_TOLERANCE_MINOR, sumDiscountTotalMinor, validateReceiptSum } from './validation.js'

describe('sumDiscountTotalMinor', () => {
  it('sums only discount lines', () => {
    expect(
      sumDiscountTotalMinor([
        { lineType: 'ITEM', totalPriceMinor: 500 },
        { lineType: 'DISCOUNT', totalPriceMinor: -100 },
        { lineType: 'DISCOUNT', totalPriceMinor: -50 },
      ]),
    ).toBe(-150)
  })

  it('returns zero without discount lines', () => {
    expect(sumDiscountTotalMinor([{ lineType: 'ITEM', totalPriceMinor: 500 }])).toBe(0)
  })
})

describe('validateReceiptSum', () => {
  it('does not match when the total is missing', () => {
    expect(validateReceiptSum([{ lineType: 'ITEM', totalPriceMinor: 100 }], null)).toEqual({
      itemsSumMinor: 100,
      matchesTotal: false,
      differenceMinor: 0,
    })
  })

  it('matches within the tolerance', () => {
    const items = [{ lineType: 'ITEM' as const, totalPriceMinor: 1000 }]
    expect(validateReceiptSum(items, 1000 - SUM_TOLERANCE_MINOR).matchesTotal).toBe(true)
    expect(validateReceiptSum(items, 1000 + SUM_TOLERANCE_MINOR).matchesTotal).toBe(true)
  })

  it('reports the signed difference outside the tolerance', () => {
    expect(validateReceiptSum([{ lineType: 'ITEM', totalPriceMinor: 1000 }], 990)).toEqual({
      itemsSumMinor: 1000,
      matchesTotal: false,
      differenceMinor: 10,
    })
    expect(validateReceiptSum([{ lineType: 'ITEM', totalPriceMinor: 900 }], 990)).toEqual({
      itemsSumMinor: 900,
      matchesTotal: false,
      differenceMinor: -90,
    })
  })

  it('includes discounts and deposits in the items sum', () => {
    expect(
      validateReceiptSum(
        [
          { lineType: 'ITEM', totalPriceMinor: 1000 },
          { lineType: 'DISCOUNT', totalPriceMinor: -100 },
          { lineType: 'DEPOSIT', totalPriceMinor: 50 },
        ],
        950,
      ),
    ).toEqual({ itemsSumMinor: 950, matchesTotal: true, differenceMinor: 0 })
  })
})
