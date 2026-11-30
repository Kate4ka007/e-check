import { describe, expect, it } from 'vitest'
import { AnalyticsQuerySchema, analyticsRangeDays } from './analytics.js'

describe('AnalyticsQuerySchema', () => {
  it('accepts a preset without dates', () => {
    expect(AnalyticsQuerySchema.safeParse({ period: 'week' }).success).toBe(true)
  })

  it('accepts a custom range', () => {
    expect(AnalyticsQuerySchema.safeParse({ from: '2026-11-01', to: '2026-11-15' }).success).toBe(
      true,
    )
  })

  it('rejects from after to', () => {
    expect(AnalyticsQuerySchema.safeParse({ from: '2026-11-15', to: '2026-11-01' }).success).toBe(
      false,
    )
  })

  it('rejects a single bound', () => {
    expect(AnalyticsQuerySchema.safeParse({ from: '2026-11-01' }).success).toBe(false)
  })

  it('rejects impossible dates', () => {
    expect(AnalyticsQuerySchema.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(
      false,
    )
  })

  it('limits the range to 366 days', () => {
    expect(AnalyticsQuerySchema.safeParse({ from: '2024-01-01', to: '2024-12-31' }).success).toBe(
      true,
    )
    expect(AnalyticsQuerySchema.safeParse({ from: '2025-01-01', to: '2026-01-02' }).success).toBe(
      false,
    )
  })
})

describe('analyticsRangeDays', () => {
  it('counts both ends', () => {
    expect(analyticsRangeDays('2026-11-30', '2026-11-30')).toBe(1)
    expect(analyticsRangeDays('2026-02-01', '2026-03-01')).toBe(29)
  })
})
