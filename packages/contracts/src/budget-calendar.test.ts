import { describe, expect, it } from 'vitest'
import { daysInMonth, isWholeMonth, isWholeYear } from './budget.js'
import { AdvancedBudgetRangeQuerySchema, calendarPeriodOf } from './advanced-budget.js'
import { analyticsRangeDays } from './analytics.js'

describe('daysInMonth', () => {
  it('handles leap years', () => {
    expect(daysInMonth(2024, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
    expect(daysInMonth(2100, 2)).toBe(28)
    expect(daysInMonth(2000, 2)).toBe(29)
  })
})

describe('isWholeMonth', () => {
  it('accepts a full calendar month', () => {
    expect(isWholeMonth('2024-02-01', '2024-02-29')).toBe(true)
    expect(isWholeMonth('2026-02-01', '2026-02-28')).toBe(true)
  })

  it('rejects partial months and ranges across months', () => {
    expect(isWholeMonth('2026-02-01', '2026-02-27')).toBe(false)
    expect(isWholeMonth('2026-02-02', '2026-02-28')).toBe(false)
    expect(isWholeMonth('2026-01-01', '2026-02-28')).toBe(false)
  })
})

describe('isWholeYear', () => {
  it('accepts only January 1 to December 31 of the same year', () => {
    expect(isWholeYear('2026-01-01', '2026-12-31')).toBe(true)
    expect(isWholeYear('2026-01-01', '2027-12-31')).toBe(false)
    expect(isWholeYear('2026-02-01', '2026-12-31')).toBe(false)
  })
})

describe('analyticsRangeDays', () => {
  it('returns null for impossible or malformed dates', () => {
    expect(analyticsRangeDays('2026-02-30', '2026-03-01')).toBeNull()
    expect(analyticsRangeDays('2026-13-01', '2026-13-02')).toBeNull()
    expect(analyticsRangeDays('bad', '2026-03-01')).toBeNull()
  })

  it('counts a single day as one', () => {
    expect(analyticsRangeDays('2026-03-01', '2026-03-01')).toBe(1)
  })
})

describe('calendarPeriodOf', () => {
  it('returns null for reversed or invalid ranges', () => {
    expect(calendarPeriodOf('2026-12-06', '2026-11-30')).toBeNull()
    expect(calendarPeriodOf('2026-02-30', '2026-03-01')).toBeNull()
  })

  it('does not treat a seven-day range starting on Sunday as a week', () => {
    expect(calendarPeriodOf('2026-11-29', '2026-12-05')).toBeNull()
  })
})

describe('AdvancedBudgetRangeQuerySchema', () => {
  it('requires from not after to', () => {
    expect(
      AdvancedBudgetRangeQuerySchema.safeParse({ from: '2026-11-01', to: '2026-11-30' }).success,
    ).toBe(true)
    expect(
      AdvancedBudgetRangeQuerySchema.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success,
    ).toBe(false)
    expect(AdvancedBudgetRangeQuerySchema.safeParse({ from: '2026-11-01' }).success).toBe(false)
  })
})
