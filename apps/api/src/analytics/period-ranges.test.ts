import { describe, expect, it } from 'vitest'
import { addDays, monthRange, previousRange, resolveRange, todayInTimeZone } from './period'

const now = new Date('2026-03-31T21:30:00.000Z')

describe('addDays', () => {
  it('crosses month, year and leap day boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
  })
})

describe('monthRange', () => {
  it('returns the previous month across a year boundary', () => {
    expect(monthRange('2026-01-15', -1)).toEqual({ from: '2025-12-01', to: '2025-12-31' })
  })

  it('returns the leap February', () => {
    expect(monthRange('2024-02-10')).toEqual({ from: '2024-02-01', to: '2024-02-29' })
  })
})

describe('todayInTimeZone', () => {
  it('falls back to UTC for an unknown timezone', () => {
    expect(todayInTimeZone('Bad/Zone', now)).toBe('2026-03-31')
  })

  it('uses the local date west of UTC', () => {
    expect(todayInTimeZone('America/New_York', new Date('2026-01-01T03:00:00Z'))).toBe('2025-12-31')
  })
})

describe('resolveRange', () => {
  it('resolves presets in the user timezone', () => {
    expect(resolveRange('Europe/Minsk', { period: 'today' }, now).range).toEqual({
      from: '2026-04-01',
      to: '2026-04-01',
    })
    expect(resolveRange('Europe/Minsk', { period: 'week' }, now).range).toEqual({
      from: '2026-03-30',
      to: '2026-04-05',
    })
    expect(resolveRange('Europe/Minsk', { period: 'prev_month' }, now).range).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
    })
    expect(resolveRange('Europe/Minsk', { period: 'year' }, now).range).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
    })
  })

  it('defaults to the current month', () => {
    expect(resolveRange('Europe/Minsk', {}, now)).toEqual({
      range: { from: '2026-04-01', to: '2026-04-30' },
      kind: 'month',
    })
  })

  it('starts the week on Monday when today is Sunday', () => {
    expect(
      resolveRange('Europe/Minsk', { period: 'week' }, new Date('2026-01-04T10:00:00Z')).range,
    ).toEqual({ from: '2025-12-29', to: '2026-01-04' })
  })

  it('prefers explicit dates over a preset', () => {
    expect(
      resolveRange('Europe/Minsk', { period: 'year', from: '2026-01-10', to: '2026-01-12' }, now),
    ).toEqual({ range: { from: '2026-01-10', to: '2026-01-12' }, kind: 'custom' })
  })
})

describe('previousRange', () => {
  it('returns the previous day and the previous week', () => {
    expect(previousRange(resolveRange('Europe/Minsk', { period: 'today' }, now))).toEqual({
      from: '2026-03-31',
      to: '2026-03-31',
    })
    expect(previousRange(resolveRange('Europe/Minsk', { period: 'week' }, now))).toEqual({
      from: '2026-03-23',
      to: '2026-03-29',
    })
  })

  it('returns the month before the previous month and the previous year', () => {
    expect(previousRange(resolveRange('Europe/Minsk', { period: 'prev_month' }, now))).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    })
    expect(previousRange(resolveRange('Europe/Minsk', { period: 'year' }, now))).toEqual({
      from: '2025-01-01',
      to: '2025-12-31',
    })
  })

  it('shifts a custom range back by its own length', () => {
    expect(
      previousRange(resolveRange('Europe/Minsk', { from: '2026-01-10', to: '2026-01-12' }, now)),
    ).toEqual({ from: '2026-01-07', to: '2026-01-09' })
    expect(
      previousRange(resolveRange('Europe/Minsk', { from: '2026-03-01', to: '2026-03-01' }, now)),
    ).toEqual({ from: '2026-02-28', to: '2026-02-28' })
  })
})
