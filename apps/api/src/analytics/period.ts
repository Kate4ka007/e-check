import type { AnalyticsPeriodName } from '@receipt-tracker/contracts'

export type DateRange = { from: string; to: string }

export type ResolvedRange = {
  range: DateRange
  kind: AnalyticsPeriodName | 'custom'
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

function utcDate(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number)
  return utcDate(new Date(Date.UTC(year, month - 1, day + days)))
}

function startOfWeek(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number)
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  const mondayOffset = weekday === 0 ? 6 : weekday - 1
  return addDays(iso, -mondayOffset)
}

export function monthRange(anchor: string, offset = 0): DateRange {
  const [year, month] = anchor.split('-').map(Number)
  const start = new Date(Date.UTC(year, month - 1 + offset, 1))
  const end = new Date(Date.UTC(year, month + offset, 0))
  return { from: utcDate(start), to: utcDate(end) }
}

export function todayInTimeZone(timeZone: string, now = new Date()): string {
  const zone = timeZone || 'UTC'
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now)
    const year = parts.find((part) => part.type === 'year')?.value
    const month = parts.find((part) => part.type === 'month')?.value
    const day = parts.find((part) => part.type === 'day')?.value
    if (!year || !month || !day) return todayInTimeZone('UTC', now)
    return `${year}-${month}-${day}`
  } catch {
    if (zone === 'UTC') throw new Error('UTC date format failed')
    return todayInTimeZone('UTC', now)
  }
}

export function resolveRange(
  timeZone: string,
  input: { period?: AnalyticsPeriodName; from?: string; to?: string },
  now = new Date(),
): ResolvedRange {
  if (input.from && input.to) {
    return { range: { from: input.from, to: input.to }, kind: 'custom' }
  }

  const today = todayInTimeZone(timeZone, now)
  const period = input.period ?? 'month'

  switch (period) {
    case 'today':
      return { range: { from: today, to: today }, kind: period }
    case 'week': {
      const from = startOfWeek(today)
      return { range: { from, to: addDays(from, 6) }, kind: period }
    }
    case 'month':
      return { range: monthRange(today, 0), kind: period }
    case 'prev_month':
      return { range: monthRange(today, -1), kind: period }
    case 'year': {
      const year = today.slice(0, 4)
      return { range: { from: `${year}-01-01`, to: `${year}-12-31` }, kind: period }
    }
  }
}

function inclusiveDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  return Math.round((end - start) / 86_400_000) + 1
}

export function previousRange(resolved: ResolvedRange): DateRange {
  const { range, kind } = resolved

  switch (kind) {
    case 'today':
      return { from: addDays(range.from, -1), to: addDays(range.from, -1) }
    case 'week':
      return { from: addDays(range.from, -7), to: addDays(range.to, -7) }
    case 'month':
    case 'prev_month':
      return monthRange(range.from, -1)
    case 'year': {
      const year = Number(range.from.slice(0, 4)) - 1
      return { from: `${year}-01-01`, to: `${year}-12-31` }
    }
    case 'custom': {
      const days = inclusiveDays(range.from, range.to)
      const to = addDays(range.from, -1)
      return { from: addDays(to, -(days - 1)), to }
    }
  }
}
