import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { AnalyticsSummarySchema } from '@receipt-tracker/contracts'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'
import { addDays, todayInTimeZone } from './period'
import { ACCESS_COOKIE } from '../auth/cookie.service'

function uniquePassword(): string {
  return `Tst-${randomUUID().slice(0, 12)}!9Xk`
}

async function registerAgent(
  app: INestApplication,
  overrides: { baseCurrency?: string; timezone?: string } = {},
) {
  const agent = request.agent(app.getHttpServer())
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      email: `analytics-${randomUUID()}@example.com`,
      password: uniquePassword(),
      timezone: overrides.timezone ?? 'Europe/Minsk',
      baseCurrency: overrides.baseCurrency ?? 'BYN',
    })
    .expect(201)
  return { agent, userId: res.body.id as string }
}

async function seedReceipt(input: {
  userId: string
  purchasedAt: string
  totalMinor: number
  currency?: string
  status?: 'DRAFT' | 'CONFIRMED' | 'ARCHIVED'
  deletedAt?: Date | null
  items?: Array<{ slug?: string | null; totalPriceMinor: number; name?: string }>
}) {
  const prisma = getTestPrisma()
  const categories = await prisma.category.findMany({ where: { userId: null, isSystem: true } })
  const bySlug = new Map(categories.map((c) => [c.slug, c.id]))

  return prisma.receipt.create({
    data: {
      userId: input.userId,
      purchasedAt: new Date(`${input.purchasedAt}T00:00:00.000Z`),
      currency: input.currency ?? 'BYN',
      totalMinor: input.totalMinor,
      status: input.status ?? 'CONFIRMED',
      processingStatus: 'COMPLETED',
      entryMode: 'MANUAL',
      deletedAt: input.deletedAt ?? null,
      items: {
        create: (input.items ?? []).map((item, position) => ({
          position,
          name: item.name ?? `Item ${position}`,
          lineType: 'ITEM',
          quantity: 1,
          unit: 'PCS',
          totalPriceMinor: item.totalPriceMinor,
          categoryId: item.slug ? (bySlug.get(item.slug) ?? null) : null,
        })),
      },
    },
  })
}

async function seedReceipts(inputs: Omit<Parameters<typeof seedReceipt>[0], 'items'>[]) {
  await getTestPrisma().receipt.createMany({
    data: inputs.map((input) => ({
      currency: 'BYN',
      status: 'CONFIRMED' as const,
      ...input,
      purchasedAt: new Date(`${input.purchasedAt}T00:00:00.000Z`),
      processingStatus: 'COMPLETED' as const,
      entryMode: 'MANUAL' as const,
    })),
  })
}

const emptySummary = {
  period: { from: '2026-08-01', to: '2026-08-31' },
  currency: 'BYN',
  totalMinor: 0,
  receiptCount: 0,
  averageReceiptMinor: 0,
  previousPeriod: { totalMinor: 0, changePercent: null },
  excludedCurrencies: [],
}

describe('analytics integration', () => {
  let app: INestApplication

  beforeAll(async () => {
    await ensureSystemCategories()
    app = await createTestApp()
  })

  afterEach(async () => {
    vi.useRealTimers()
    await resetTestData()
    await ensureSystemCategories()
  })

  afterAll(async () => {
    await app.close()
    await disconnectTestPrisma()
  })

  it('rejects unauthenticated requests to all analytics endpoints', async () => {
    const server = app.getHttpServer()
    await request(server).get('/api/v1/analytics/overview').expect(401)
    await request(server).get('/api/v1/analytics/summary').expect(401)
    await request(server).get('/api/v1/analytics/by-category').expect(401)
    await request(server).get('/api/v1/analytics/timeline').expect(401)
    await request(server)
      .get('/api/v1/analytics/summary')
      .set('Cookie', `${ACCESS_COOKIE}=invalid`)
      .expect(401)
  })

  it('validates analytics query parameters', async () => {
    const { agent } = await registerAgent(app)

    const queries = [
      'from=2026-08-01',
      'to=2026-08-01',
      'from=2026-08-10&to=2026-08-01',
      'from=2026-02-30&to=2026-03-01',
      'from=2025-01-01&to=2026-12-31',
      'period=decade',
    ]
    for (const query of queries) {
      const res = await agent.get('/api/v1/analytics/summary?' + query).expect(422)
      expect(res.body.code).toBe('VALIDATION_FAILED')
    }
  })

  it('returns empty metrics when user has no confirmed receipts', async () => {
    const { agent } = await registerAgent(app)

    const res = await agent
      .get('/api/v1/analytics/overview?from=2026-08-01&to=2026-08-03&granularity=day')
      .expect(200)

    expect(res.body.summary).toMatchObject({
      currency: 'BYN',
      totalMinor: 0,
      receiptCount: 0,
      averageReceiptMinor: 0,
      previousPeriod: { totalMinor: 0, changePercent: null },
      excludedCurrencies: [],
    })
    expect(res.body.byCategory.items).toEqual([])
    expect(res.body.timeline.points).toHaveLength(3)
    expect(
      res.body.timeline.points.every((p: { amountMinor: number }) => p.amountMinor === 0),
    ).toBe(true)
  })

  it('ignores draft and soft-deleted receipts and includes archived receipts', async () => {
    const { agent, userId } = await registerAgent(app)

    await seedReceipt({ userId, purchasedAt: '2026-08-05', totalMinor: 1000, status: 'CONFIRMED' })
    await seedReceipt({ userId, purchasedAt: '2026-08-06', totalMinor: 500, status: 'ARCHIVED' })
    await seedReceipt({ userId, purchasedAt: '2026-08-07', totalMinor: 9000, status: 'DRAFT' })
    await seedReceipt({
      userId,
      purchasedAt: '2026-08-08',
      totalMinor: 8000,
      status: 'CONFIRMED',
      deletedAt: new Date(),
    })

    const res = await agent
      .get('/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(res.body.totalMinor).toBe(1500)
    expect(res.body.receiptCount).toBe(2)
    expect(res.body.averageReceiptMinor).toBe(750)
  })

  it('compares current period totals against previous period', async () => {
    const { agent, userId } = await registerAgent(app)

    await seedReceipt({ userId, purchasedAt: '2026-07-10', totalMinor: 2000 })
    await seedReceipt({ userId, purchasedAt: '2026-08-10', totalMinor: 1500 })

    const res = await agent
      .get('/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(res.body.totalMinor).toBe(1500)
    expect(res.body.previousPeriod).toEqual({
      totalMinor: 2000,
      changePercent: -25,
    })
  })

  it('excludes non-base-currency receipts from totals and lists them in excludedCurrencies', async () => {
    const { agent, userId } = await registerAgent(app, { baseCurrency: 'BYN' })

    await seedReceipt({ userId, purchasedAt: '2026-08-02', totalMinor: 1000, currency: 'BYN' })
    await seedReceipt({ userId, purchasedAt: '2026-08-03', totalMinor: 500, currency: 'EUR' })
    await seedReceipt({ userId, purchasedAt: '2026-08-04', totalMinor: 300, currency: 'EUR' })
    await seedReceipt({ userId, purchasedAt: '2026-08-05', totalMinor: 400, currency: 'USD' })

    const res = await agent
      .get('/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(res.body.totalMinor).toBe(1000)
    expect(res.body.receiptCount).toBe(1)
    expect(res.body.excludedCurrencies).toEqual([
      { currency: 'EUR', receiptCount: 2 },
      { currency: 'USD', receiptCount: 1 },
    ])
  })

  it('computes by-category breakdown including uncategorized gap', async () => {
    const { agent, userId } = await registerAgent(app)

    await seedReceipt({
      userId,
      purchasedAt: '2026-08-10',
      totalMinor: 1000,
      items: [
        { slug: 'groceries', totalPriceMinor: 600 },
        { slug: 'transport', totalPriceMinor: 250 },
      ],
    })

    const res = await agent
      .get('/api/v1/analytics/by-category?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(res.body.currency).toBe('BYN')
    expect(res.body.totalMinor).toBe(1000)
    expect(
      res.body.items.map((i: { slug: string; amountMinor: number }) => [i.slug, i.amountMinor]),
    ).toEqual([
      ['groceries', 600],
      ['transport', 250],
      ['uncategorized', 150],
    ])
  })

  it('builds timeline with day, week and month granularities', async () => {
    const { agent, userId } = await registerAgent(app)

    await seedReceipt({ userId, purchasedAt: '2026-08-03', totalMinor: 100 })
    await seedReceipt({ userId, purchasedAt: '2026-08-05', totalMinor: 200 })
    await seedReceipt({ userId, purchasedAt: '2026-09-02', totalMinor: 500 })

    const daily = await agent
      .get('/api/v1/analytics/timeline?from=2026-08-03&to=2026-08-05&granularity=day')
      .expect(200)
    expect(daily.body.points).toEqual([
      { date: '2026-08-03', amountMinor: 100, receiptCount: 1 },
      { date: '2026-08-04', amountMinor: 0, receiptCount: 0 },
      { date: '2026-08-05', amountMinor: 200, receiptCount: 1 },
    ])

    const weekly = await agent
      .get('/api/v1/analytics/timeline?from=2026-08-03&to=2026-08-10&granularity=week')
      .expect(200)
    expect(weekly.body.points).toEqual([
      { date: '2026-08-03', amountMinor: 300, receiptCount: 2 },
      { date: '2026-08-10', amountMinor: 0, receiptCount: 0 },
    ])

    const monthly = await agent
      .get('/api/v1/analytics/timeline?from=2026-08-01&to=2026-09-30&granularity=month')
      .expect(200)
    expect(monthly.body.points).toEqual([
      { date: '2026-08-01', amountMinor: 300, receiptCount: 2 },
      { date: '2026-09-01', amountMinor: 500, receiptCount: 1 },
    ])
  })

  it('returns consistent overview combining summary, byCategory and timeline', async () => {
    const { agent, userId } = await registerAgent(app)

    await seedReceipt({
      userId,
      purchasedAt: '2026-08-15',
      totalMinor: 1200,
      items: [{ slug: 'health', totalPriceMinor: 1200 }],
    })

    const res = await agent
      .get('/api/v1/analytics/overview?from=2026-08-15&to=2026-08-15&granularity=day')
      .expect(200)

    expect(res.body.summary.totalMinor).toBe(1200)
    expect(res.body.byCategory.totalMinor).toBe(1200)
    expect(res.body.byCategory.items[0].slug).toBe('health')
    expect(res.body.timeline.points).toEqual([
      { date: '2026-08-15', amountMinor: 1200, receiptCount: 1 },
    ])
  })

  it('supports period presets including today and month', async () => {
    const { agent, userId } = await registerAgent(app, { timezone: 'Europe/Minsk' })
    const today = todayInTimeZone('Europe/Minsk')

    await seedReceipt({ userId, purchasedAt: today, totalMinor: 750 })

    const todayRes = await agent.get('/api/v1/analytics/summary?period=today').expect(200)
    expect(todayRes.body.period).toEqual({ from: today, to: today })
    expect(todayRes.body.totalMinor).toBe(750)

    const monthRes = await agent.get('/api/v1/analytics/summary?period=month').expect(200)
    expect(monthRes.body.totalMinor).toBe(750)
  })

  it('isolates analytics data between users', async () => {
    const userA = await registerAgent(app)
    const userB = await registerAgent(app)

    await seedReceipt({
      userId: userA.userId,
      purchasedAt: '2026-08-10',
      totalMinor: 4000,
      items: [{ slug: 'groceries', totalPriceMinor: 4000 }],
    })

    const resB = await userB.agent
      .get('/api/v1/analytics/overview?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(resB.body.summary.totalMinor).toBe(0)
    expect(resB.body.byCategory.items).toEqual([])
  })

  it('respects user baseCurrency on all endpoints', async () => {
    const { agent, userId } = await registerAgent(app, { baseCurrency: 'EUR' })

    await seedReceipt({ userId, purchasedAt: '2026-08-10', totalMinor: 2500, currency: 'EUR' })
    await seedReceipt({ userId, purchasedAt: '2026-08-11', totalMinor: 1000, currency: 'BYN' })

    const res = await agent
      .get('/api/v1/analytics/overview?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(res.body.summary.currency).toBe('EUR')
    expect(res.body.summary.totalMinor).toBe(2500)
    expect(res.body.summary.excludedCurrencies).toEqual([{ currency: 'BYN', receiptCount: 1 }])
  })

  it('isolates summary, previous period and excluded currencies between users', async () => {
    const userA = await registerAgent(app)
    const userB = await registerAgent(app)
    await seedReceipts([
      { userId: userA.userId, purchasedAt: '2026-08-05', totalMinor: 1000 },
      { userId: userA.userId, purchasedAt: '2026-07-25', totalMinor: 2000 },
      { userId: userA.userId, purchasedAt: '2026-08-06', totalMinor: 300, currency: 'USD' },
      { userId: userB.userId, purchasedAt: '2026-07-25', totalMinor: 9000 },
      { userId: userB.userId, purchasedAt: '2026-08-05', totalMinor: 7000, currency: 'PLN' },
    ])

    const url = '/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31'
    const resA = await userA.agent.get(url).expect(200)
    expect(AnalyticsSummarySchema.strict().parse(resA.body)).toEqual({
      ...emptySummary,
      totalMinor: 1000,
      receiptCount: 1,
      averageReceiptMinor: 1000,
      previousPeriod: { totalMinor: 2000, changePercent: -50 },
      excludedCurrencies: [{ currency: 'USD', receiptCount: 1 }],
    })
    const resB = await userB.agent.get(url).expect(200)
    expect(resB.body).toEqual({
      ...emptySummary,
      previousPeriod: { totalMinor: 9000, changePercent: -100 },
      excludedCurrencies: [{ currency: 'PLN', receiptCount: 1 }],
    })

    const empty = await userB.agent
      .get('/api/v1/analytics/summary?from=2026-10-01&to=2026-10-31')
      .expect(200)
    expect(empty.body).toEqual({
      ...emptySummary,
      period: { from: '2026-10-01', to: '2026-10-31' },
    })
  })

  it('ignores drafts and deleted receipts in the previous period and excluded currencies', async () => {
    const { agent, userId } = await registerAgent(app)
    const deletedAt = new Date('2026-08-20T00:00:00Z')
    await seedReceipts([
      { userId, purchasedAt: '2026-07-05', totalMinor: 1000 },
      { userId, purchasedAt: '2026-07-06', totalMinor: 500, status: 'ARCHIVED' },
      { userId, purchasedAt: '2026-07-07', totalMinor: 9000, status: 'DRAFT' },
      { userId, purchasedAt: '2026-07-08', totalMinor: 8000, deletedAt },
      { userId, purchasedAt: '2026-07-09', totalMinor: 7000, currency: 'EUR' },
      { userId, purchasedAt: '2026-08-05', totalMinor: 3000 },
      { userId, purchasedAt: '2026-08-06', totalMinor: 100, currency: 'PLN', status: 'ARCHIVED' },
      { userId, purchasedAt: '2026-08-07', totalMinor: 100, currency: 'USD', status: 'DRAFT' },
      { userId, purchasedAt: '2026-08-08', totalMinor: 100, currency: 'EUR', deletedAt },
    ])

    const res = await agent
      .get('/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31')
      .expect(200)
    expect(res.body).toMatchObject({
      totalMinor: 3000,
      receiptCount: 1,
      previousPeriod: { totalMinor: 1500, changePercent: 100 },
      excludedCurrencies: [{ currency: 'PLN', receiptCount: 1 }],
    })
  })

  it.each([
    { from: '2026-12-30', to: '2027-01-01' },
    { from: '2024-02-28', to: '2024-03-01' },
  ])('includes both boundaries of the custom range $from to $to', async ({ from, to }) => {
    const { agent, userId } = await registerAgent(app)
    await seedReceipts(
      [-3, -2, -1, 0, 1, 2, 3].map((offset) => ({
        userId,
        purchasedAt: addDays(from, offset),
        totalMinor: 100 * 2 ** (offset + 3),
      })),
    )

    const res = await agent
      .get('/api/v1/analytics/summary?from=' + from + '&to=' + to + '&period=month')
      .expect(200)
    expect(res.body).toMatchObject({
      period: { from, to },
      totalMinor: 5600,
      receiptCount: 3,
      averageReceiptMinor: 1867,
      previousPeriod: { totalMinor: 700, changePercent: 700 },
    })
  })

  it.each([
    {
      now: '2026-12-31T22:30:00.000Z',
      timezone: 'Europe/Minsk',
      east: [
        '2027-01-01/2027-01-01',
        '2026-12-28/2027-01-03',
        '2027-01-01/2027-01-31',
        '2026-12-01/2026-12-31',
        '2027-01-01/2027-12-31',
      ],
      west: [
        '2026-12-31/2026-12-31',
        '2026-12-28/2027-01-03',
        '2026-12-01/2026-12-31',
        '2026-11-01/2026-11-30',
        '2026-01-01/2026-12-31',
      ],
    },
    {
      now: '2026-05-31T22:30:00.000Z',
      timezone: 'Pacific/Kiritimati',
      east: [
        '2026-06-01/2026-06-01',
        '2026-06-01/2026-06-07',
        '2026-06-01/2026-06-30',
        '2026-05-01/2026-05-31',
        '2026-01-01/2026-12-31',
      ],
      west: [
        '2026-05-31/2026-05-31',
        '2026-05-25/2026-05-31',
        '2026-05-01/2026-05-31',
        '2026-04-01/2026-04-30',
        '2026-01-01/2026-12-31',
      ],
    },
  ])(
    'resolves named periods in each user timezone at $now',
    async ({ now, timezone, east, west }) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
      for (const [zone, expected] of [
        [timezone, east],
        ['America/Los_Angeles', west],
      ] as const) {
        const { agent, userId } = await registerAgent(app, { timezone: zone })
        const today = expected[0]!.split('/')[0]!
        await seedReceipt({ userId, purchasedAt: today, totalMinor: 600 })
        await seedReceipt({ userId, purchasedAt: '2024-01-15', totalMinor: 300 })

        const queries = [
          '?period=today',
          '?period=week',
          '?period=month',
          '?period=prev_month',
          '?period=year',
          '',
        ]
        for (const [index, query] of queries.entries()) {
          const range = expected[index === 5 ? 2 : index]!.split('/')
          const res = await agent.get('/api/v1/analytics/summary' + query).expect(200)
          expect(res.body.period).toEqual({ from: range[0], to: range[1] })
          expect(res.body).toMatchObject(
            query === '?period=prev_month'
              ? { totalMinor: 0, receiptCount: 0 }
              : { totalMinor: 600, receiptCount: 1 },
          )
        }

        const custom = await agent
          .get('/api/v1/analytics/summary?from=2024-01-15&to=2024-01-15&period=year')
          .expect(200)
        expect(custom.body).toMatchObject({
          period: { from: '2024-01-15', to: '2024-01-15' },
          totalMinor: 300,
        })
      }
    },
  )

  it('compares a named month with the previous calendar month', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-10T12:00:00Z') })
    const { agent, userId } = await registerAgent(app)
    await seedReceipts([
      { userId, purchasedAt: '2026-02-01', totalMinor: 1000 },
      { userId, purchasedAt: '2026-02-28', totalMinor: 2000 },
      { userId, purchasedAt: '2026-02-15', totalMinor: 5000, currency: 'EUR' },
      { userId, purchasedAt: '2026-03-01', totalMinor: 1000 },
      { userId, purchasedAt: '2026-03-31', totalMinor: 3001 },
    ])

    const res = await agent.get('/api/v1/analytics/summary?period=month').expect(200)
    expect(res.body).toMatchObject({
      period: { from: '2026-03-01', to: '2026-03-31' },
      totalMinor: 4001,
      receiptCount: 2,
      averageReceiptMinor: 2001,
      previousPeriod: { totalMinor: 3000, changePercent: 33.4 },
      excludedCurrencies: [],
    })
  })

  it.each([
    { now: '2026-03-29T12:00:00Z', from: '2026-03-01', to: '2026-03-31' },
    { now: '2026-10-25T12:00:00Z', from: '2026-10-01', to: '2026-10-31' },
  ])('keeps every day from $from to $to across daylight saving in Europe/Berlin', async (test) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(test.now) })
    const { agent, userId } = await registerAgent(app, { timezone: 'Europe/Berlin' })
    const days = Array.from({ length: 31 }, (_, index) => addDays(test.from, index))
    await seedReceipts([
      { userId, purchasedAt: addDays(test.from, -1), totalMinor: 1000 },
      ...days.map((purchasedAt) => ({ userId, purchasedAt, totalMinor: 100 })),
      { userId, purchasedAt: addDays(test.to, 1), totalMinor: 5000 },
    ])

    const res = await agent.get('/api/v1/analytics/summary?period=month').expect(200)
    expect(res.body).toMatchObject({
      period: { from: test.from, to: test.to },
      totalMinor: 3100,
      receiptCount: 31,
      previousPeriod: { totalMinor: 1000, changePercent: 210 },
    })
  })
})
