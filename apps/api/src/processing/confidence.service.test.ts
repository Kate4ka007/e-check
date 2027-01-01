import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ParsedReceipt } from '@receipt-tracker/contracts'
import { computeReceiptConfidence, isReasonableDate } from './confidence.service'

const parsed = {} as ParsedReceipt

afterEach(() => {
  vi.useRealTimers()
})

describe('computeReceiptConfidence', () => {
  it('is high when items match the total', () => {
    expect(
      computeReceiptConfidence(parsed, [{ lineType: 'ITEM', totalPriceMinor: 1000 }], 1001),
    ).toBe('HIGH')
  })

  it('is medium when the difference is within 5%', () => {
    expect(
      computeReceiptConfidence(parsed, [{ lineType: 'ITEM', totalPriceMinor: 1050 }], 1000),
    ).toBe('MEDIUM')
  })

  it('is low when the difference is above 5%', () => {
    expect(
      computeReceiptConfidence(parsed, [{ lineType: 'ITEM', totalPriceMinor: 1060 }], 1000),
    ).toBe('LOW')
  })

  it('is low without a total or without items', () => {
    expect(
      computeReceiptConfidence(parsed, [{ lineType: 'ITEM', totalPriceMinor: 1000 }], null),
    ).toBe('LOW')
    expect(computeReceiptConfidence(parsed, [], 1000)).toBe('LOW')
  })
})

describe('isReasonableDate', () => {
  it('rejects missing and invalid dates', () => {
    expect(isReasonableDate(null)).toBe(false)
    expect(isReasonableDate('not-a-date')).toBe(false)
  })

  it('accepts recent dates and tomorrow but not the far future or past', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))

    expect(isReasonableDate('2026-06-15')).toBe(true)
    expect(isReasonableDate('2026-06-16')).toBe(true)
    expect(isReasonableDate('2026-06-17')).toBe(false)
    expect(isReasonableDate('2016-06-20')).toBe(true)
    expect(isReasonableDate('2016-06-10')).toBe(false)
  })
})
