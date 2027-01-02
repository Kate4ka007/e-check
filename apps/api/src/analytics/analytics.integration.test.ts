import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import {
  AnalyticsByCategorySchema,
  AnalyticsByMerchantSchema,
  AnalyticsOverviewSchema,
  AnalyticsSummarySchema,
  AnalyticsGranularitySchema,
  AnalyticsTimelineSchema,
  type AnalyticsQuery,
  type AnalyticsSummary,
} from '@receipt-tracker/contracts'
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
  merchantId?: string | null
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
      merchantId: input.merchantId ?? null,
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

const analyticsBreakdownEndpoints = [
  { path: 'by-category', parse: (body: unknown) => AnalyticsByCategorySchema.strict().parse(body) },
  { path: 'by-merchant', parse: (body: unknown) => AnalyticsByMerchantSchema.strict().parse(body) },
  { path: 'timeline', parse: (body: unknown) => AnalyticsTimelineSchema.strict().parse(body) },
]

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

    for (const { path, parse } of analyticsBreakdownEndpoints) {
      const detail = await agent
        .get('/api/v1/analytics/' + path + '?from=2026-08-01&to=2026-08-03')
        .expect(200)
      expect(parse(detail.body).excludedCurrencies).toEqual([])
    }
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
    await seedReceipt({ userId, purchasedAt: '2026-08-06', totalMinor: 200, currency: 'AUD' })

    const res = await agent
      .get('/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31')
      .expect(200)

    expect(res.body.totalMinor).toBe(1000)
    expect(res.body.receiptCount).toBe(1)
    expect(res.body.excludedCurrencies).toEqual([
      { currency: 'AUD', receiptCount: 1 },
      { currency: 'EUR', receiptCount: 2 },
      { currency: 'USD', receiptCount: 1 },
    ])

    for (const { path, parse } of analyticsBreakdownEndpoints) {
      const detail = await agent
        .get('/api/v1/analytics/' + path + '?from=2026-08-01&to=2026-08-31')
        .expect(200)
      const parsed = parse(detail.body)
      expect(parsed.currency).toBe('BYN')
      expect(parsed.excludedCurrencies).toEqual([
        { currency: 'AUD', receiptCount: 1 },
        { currency: 'EUR', receiptCount: 2 },
        { currency: 'USD', receiptCount: 1 },
      ])
      expect(parsed.excludedCurrencies).toEqual(res.body.excludedCurrencies)
      if ('points' in parsed) {
        expect(parsed.points.reduce((sum, point) => sum + point.amountMinor, 0)).toBe(1000)
        expect(parsed.points.reduce((sum, point) => sum + point.receiptCount, 0)).toBe(1)
      } else {
        expect(parsed.totalMinor).toBe(1000)
        expect(parsed.items.map((item) => [item.amountMinor, item.share])).toEqual([[1000, 1]])
      }
    }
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

    expect(AnalyticsOverviewSchema.safeParse(res.body).success).toBe(true)
    expect(res.body.summary).toHaveProperty('excludedCurrencies', [])
    expect(res.body).not.toHaveProperty('excludedCurrencies')
    expect(res.body.byCategory).not.toHaveProperty('excludedCurrencies')
    expect(res.body.timeline).not.toHaveProperty('excludedCurrencies')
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

    for (const { path, parse } of analyticsBreakdownEndpoints) {
      const current = await agent
        .get('/api/v1/analytics/' + path + '?from=2026-08-01&to=2026-08-31')
        .expect(200)
      expect(parse(current.body)).toMatchObject({
        currency: 'EUR',
        excludedCurrencies: [{ currency: 'BYN', receiptCount: 1 }],
      })

      const foreignOnly = await agent
        .get('/api/v1/analytics/' + path + '?from=2026-08-11&to=2026-08-11')
        .expect(200)
      const parsed = parse(foreignOnly.body)
      expect(parsed.currency).toBe('EUR')
      expect(parsed.excludedCurrencies).toEqual([{ currency: 'BYN', receiptCount: 1 }])
      if ('points' in parsed) {
        expect(parsed.points).toEqual([{ date: '2026-08-11', amountMinor: 0, receiptCount: 0 }])
      } else {
        expect(parsed).toMatchObject({ totalMinor: 0, items: [] })
      }
    }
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

    for (const { path, parse } of analyticsBreakdownEndpoints) {
      const detailUrl = '/api/v1/analytics/' + path + '?from=2026-08-01&to=2026-08-31'
      const detailA = await userA.agent.get(detailUrl).expect(200)
      const detailB = await userB.agent.get(detailUrl).expect(200)
      expect(parse(detailA.body).excludedCurrencies).toEqual([{ currency: 'USD', receiptCount: 1 }])
      expect(parse(detailB.body).excludedCurrencies).toEqual([{ currency: 'PLN', receiptCount: 1 }])
    }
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
      { userId, purchasedAt: '2026-08-09', totalMinor: 100, currency: 'PLN', status: 'CONFIRMED' },
      { userId, purchasedAt: '2026-09-01', totalMinor: 100, currency: 'GBP' },
    ])

    const res = await agent
      .get('/api/v1/analytics/summary?from=2026-08-01&to=2026-08-31')
      .expect(200)
    expect(res.body).toMatchObject({
      totalMinor: 3000,
      receiptCount: 1,
      previousPeriod: { totalMinor: 1500, changePercent: 100 },
      excludedCurrencies: [{ currency: 'PLN', receiptCount: 2 }],
    })

    for (const { path, parse } of analyticsBreakdownEndpoints) {
      const detail = await agent
        .get('/api/v1/analytics/' + path + '?from=2026-08-01&to=2026-08-31')
        .expect(200)
      expect(parse(detail.body).excludedCurrencies).toEqual([{ currency: 'PLN', receiptCount: 2 }])
    }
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

  describe('analytics invariant', () => {
    type Expected = Pick<
      AnalyticsSummary,
      'period' | 'totalMinor' | 'receiptCount' | 'excludedCurrencies'
    >
    type Boundary = [date: string, amount: number, currency?: string]

    const december: Expected = {
      period: { from: '2026-12-01', to: '2026-12-31' },
      totalMinor: 3340,
      receiptCount: 8,
      excludedCurrencies: [
        { currency: 'GBP', receiptCount: 1 },
        { currency: 'PLN', receiptCount: 1 },
        { currency: 'USD', receiptCount: 1 },
      ],
    }
    const january: Expected = {
      period: { from: '2027-01-01', to: '2027-01-31' },
      totalMinor: 5600,
      receiptCount: 9,
      excludedCurrencies: [
        { currency: 'EUR', receiptCount: 1 },
        { currency: 'JPY', receiptCount: 1 },
        { currency: 'PLN', receiptCount: 2 },
        { currency: 'USD', receiptCount: 1 },
      ],
    }
    const newYearRange: Expected = {
      period: { from: '2026-12-30', to: '2027-01-05' },
      totalMinor: 6960,
      receiptCount: 13,
      excludedCurrencies: [
        { currency: 'EUR', receiptCount: 1 },
        { currency: 'PLN', receiptCount: 3 },
        { currency: 'USD', receiptCount: 2 },
      ],
    }
    const newYearBoundaries: Boundary[] = [
      ['2026-11-30', 10],
      ['2026-12-01', 20],
      ['2026-12-29', 40, 'GBP'],
      ['2026-12-30', 80],
      ['2027-01-02', 160],
      ['2027-01-05', 320, 'EUR'],
      ['2027-01-06', 640, 'JPY'],
      ['2027-01-31', 1280],
      ['2027-02-01', 2560],
    ]

    it.each<{
      timezone: string
      days: string[]
      boundaries: Boundary[]
      checks: Array<[AnalyticsQuery, Expected]>
    }>([
      {
        timezone: 'Pacific/Kiritimati',
        days: ['2026-12-31', '2027-01-01'],
        boundaries: newYearBoundaries,
        checks: [
          [
            { period: 'today' },
            {
              period: { from: '2027-01-01', to: '2027-01-01' },
              totalMinor: 3200,
              receiptCount: 5,
              excludedCurrencies: [
                { currency: 'PLN', receiptCount: 2 },
                { currency: 'USD', receiptCount: 1 },
              ],
            },
          ],
          [{ period: 'month' }, january],
          [{}, january],
          [newYearRange.period, newYearRange],
        ],
      },
      {
        timezone: 'America/Los_Angeles',
        days: ['2026-12-31', '2027-01-01'],
        boundaries: newYearBoundaries,
        checks: [
          [
            { period: 'today' },
            {
              period: { from: '2026-12-31', to: '2026-12-31' },
              totalMinor: 3200,
              receiptCount: 5,
              excludedCurrencies: [
                { currency: 'PLN', receiptCount: 1 },
                { currency: 'USD', receiptCount: 1 },
              ],
            },
          ],
          [{ period: 'month' }, december],
          [{}, december],
          [newYearRange.period, newYearRange],
        ],
      },
      {
        timezone: 'Europe/Berlin',
        days: ['2026-03-28', '2026-03-29'],
        boundaries: [
          ['2026-03-26', 40, 'GBP'],
          ['2026-03-27', 80],
          ['2026-03-30', 160],
          ['2026-04-02', 320, 'EUR'],
          ['2026-04-03', 640, 'JPY'],
        ],
        checks: [
          [
            { from: '2026-03-27', to: '2026-04-02' },
            { ...newYearRange, period: { from: '2026-03-27', to: '2026-04-02' } },
          ],
          [
            { from: '2026-06-10', to: '2026-06-12' },
            {
              period: { from: '2026-06-10', to: '2026-06-12' },
              totalMinor: 0,
              receiptCount: 0,
              excludedCurrencies: [],
            },
          ],
          [
            { from: '2026-07-10', to: '2026-07-12' },
            {
              period: { from: '2026-07-10', to: '2026-07-12' },
              totalMinor: 0,
              receiptCount: 0,
              excludedCurrencies: [
                { currency: 'PLN', receiptCount: 1 },
                { currency: 'USD', receiptCount: 1 },
              ],
            },
          ],
        ],
      },
    ])('keeps totals, breakdowns and excluded currencies consistent in $timezone', async (test) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T22:30:00Z') })
      const { agent, userId } = await registerAgent(app, {
        timezone: test.timezone,
        baseCurrency: 'BYN',
      })
      const other = await registerAgent(app, { timezone: test.timezone, baseCurrency: 'BYN' })
      async function seedMerchant(name: string) {
        return getTestPrisma().merchant.create({
          data: { userId, name, normalizedName: name.trim().toLowerCase() },
        })
      }
      const lidl = await seedMerchant('LIDL')
      const alpha = await seedMerchant('Alpha')

      const bulk: Parameters<typeof seedReceipts>[0] = test.boundaries.flatMap(
        ([purchasedAt, totalMinor, currency]) => [
          { userId, purchasedAt, totalMinor, merchantId: null },
          ...(currency ? [{ userId, purchasedAt, totalMinor: 7000, currency }] : []),
        ],
      )
      const deletedAt = new Date('2026-12-31T22:00:00Z')

      await Promise.all(
        test.days.flatMap((purchasedAt, index) => {
          const base = { userId, purchasedAt }
          bulk.push(
            { ...base, totalMinor: 300, merchantId: null, status: 'ARCHIVED' },
            { ...base, totalMinor: 9000, status: 'DRAFT', merchantId: lidl.id },
            { ...base, totalMinor: 9000, deletedAt, merchantId: null },
            { ...base, totalMinor: 9000, currency: 'USD', status: 'DRAFT' },
            { ...base, totalMinor: 9000, currency: 'CAD', status: 'DRAFT' },
            { ...base, totalMinor: 9000, currency: 'PLN', deletedAt },
            { ...base, totalMinor: 9000, currency: 'CHF', deletedAt, status: 'ARCHIVED' },
            { userId: other.userId, purchasedAt, totalMinor: 9000 },
            { userId: other.userId, purchasedAt, totalMinor: 9000, currency: 'SEK' },
          )
          if (index === 1) {
            bulk.push({ ...base, totalMinor: 450, currency: 'PLN', merchantId: null })
          }
          return [
            seedReceipt({
              ...base,
              totalMinor: 1000,
              merchantId: lidl.id,
              items: [
                { slug: 'groceries', totalPriceMinor: 600 },
                { slug: 'transport', totalPriceMinor: 250 },
                { slug: 'health', totalPriceMinor: 150 },
              ],
            }),
            seedReceipt({
              ...base,
              totalMinor: 800,
              status: 'ARCHIVED',
              merchantId: alpha.id,
              items: [{ slug: 'health', totalPriceMinor: 500 }],
            }),
            seedReceipt({
              ...base,
              totalMinor: 200,
              merchantId: null,
              items: [{ slug: null, totalPriceMinor: 200 }],
            }),
            seedReceipt({
              ...base,
              totalMinor: 900,
              merchantId: lidl.id,
              items: [{ slug: 'groceries', totalPriceMinor: 2000 }],
            }),
            seedReceipt({
              ...base,
              totalMinor: 500,
              currency: 'USD',
              merchantId: index === 0 ? lidl.id : null,
              items: [{ slug: index === 0 ? 'groceries' : null, totalPriceMinor: 500 }],
            }),
            seedReceipt({
              ...base,
              totalMinor: 400,
              currency: 'PLN',
              status: 'ARCHIVED',
              merchantId: index === 0 ? null : alpha.id,
              items: index === 0 ? [] : [{ slug: 'transport', totalPriceMinor: 400 }],
            }),
          ]
        }),
      )
      if (test.timezone === 'Europe/Berlin') {
        bulk.push(
          { userId, purchasedAt: '2026-07-10', totalMinor: 500, currency: 'USD' },
          { userId, purchasedAt: '2026-07-12', totalMinor: 400, currency: 'PLN' },
        )
      }
      await seedReceipts(bulk)

      function get(path: string, query: AnalyticsQuery) {
        return agent
          .get('/api/v1/analytics/' + path)
          .query(query)
          .expect(200)
      }
      const sum = (items: Array<{ amountMinor: number }>) =>
        items.reduce((total, item) => total + item.amountMinor, 0)

      async function check(query: AnalyticsQuery, expected: Expected) {
        const [summaryRes, categoryRes, merchantRes] = await Promise.all([
          get('summary', query),
          get('by-category', query),
          get('by-merchant', query),
        ])
        const summary = AnalyticsSummarySchema.parse(summaryRes.body)
        const byCategory = AnalyticsByCategorySchema.parse(categoryRes.body)
        const byMerchant = AnalyticsByMerchantSchema.parse(merchantRes.body)
        const { excludedCurrencies: _categoryExcluded, ...categoryRest } = byCategory
        const context = JSON.stringify(query)

        expect(
          {
            period: summary.period,
            totalMinor: summary.totalMinor,
            receiptCount: summary.receiptCount,
          },
          context,
        ).toEqual({
          period: expected.period,
          totalMinor: expected.totalMinor,
          receiptCount: expected.receiptCount,
        })
        for (const amount of [
          sum(byCategory.items),
          sum(byMerchant.items),
          byCategory.totalMinor,
          byMerchant.totalMinor,
        ]) {
          expect(amount, context).toBe(expected.totalMinor)
        }
        for (const response of [summary, byCategory, byMerchant]) {
          expect(response.currency, context).toBe('BYN')
          expect(response.excludedCurrencies, context).toEqual(expected.excludedCurrencies)
        }

        for (const granularity of AnalyticsGranularitySchema.options) {
          const detailQuery = { ...query, granularity }
          const [timelineRes, overviewRes] = await Promise.all([
            get('timeline', detailQuery),
            get('overview', detailQuery),
          ])
          expect(overviewRes.body).not.toHaveProperty('excludedCurrencies')
          expect(overviewRes.body.byCategory).not.toHaveProperty('excludedCurrencies')
          expect(overviewRes.body.timeline).not.toHaveProperty('excludedCurrencies')
          expect(overviewRes.body.summary.excludedCurrencies).toEqual(expected.excludedCurrencies)

          const timeline = AnalyticsTimelineSchema.parse(timelineRes.body)
          const overview = AnalyticsOverviewSchema.parse(overviewRes.body)
          const { excludedCurrencies: timelineExcluded, ...timelineRest } = timeline

          expect(sum(timeline.points), JSON.stringify(detailQuery)).toBe(expected.totalMinor)
          expect(timeline.points.reduce((total, point) => total + point.receiptCount, 0)).toBe(
            summary.receiptCount,
          )
          for (const response of [
            timeline,
            overview.summary,
            overview.byCategory,
            overview.timeline,
          ]) {
            expect(response.currency).toBe('BYN')
          }
          expect(timelineExcluded).toEqual(expected.excludedCurrencies)
          expect(overview.summary).toEqual(summary)
          expect(overview.byCategory).toEqual(categoryRest)
          expect(overview.timeline).toEqual(timelineRest)
        }

        return { byCategory, byMerchant }
      }

      for (const [query, expected] of test.checks) {
        const { byCategory, byMerchant } = await check(query, expected)
        if (expected.totalMinor > 0) {
          expect(byCategory.items).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ slug: 'groceries' }),
              expect.objectContaining({ slug: 'transport' }),
              expect.objectContaining({ slug: 'health' }),
              expect.objectContaining({ slug: 'uncategorized' }),
            ]),
          )
          expect(byMerchant.items.map((item) => item.merchantId)).toEqual(
            expect.arrayContaining([lidl.id, alpha.id, null]),
          )
          if (query.period === 'today') {
            expect(
              byCategory.items.find((item) => item.slug === 'uncategorized')?.amountMinor,
            ).toBe(-300)
          }
        } else {
          expect(byCategory.items).toEqual([])
          expect(byMerchant.items).toEqual([])
        }
      }
    })
  })

  describe('by-merchant', () => {
    const range = '?from=2026-08-01&to=2026-08-31'
    const url = '/api/v1/analytics/by-merchant'

    async function seedMerchant(userId: string, name: string) {
      return getTestPrisma().merchant.create({
        data: { userId, name, normalizedName: name.trim().toLowerCase() },
      })
    }

    it('rejects requests without a session or with an invalid session', async () => {
      const server = app.getHttpServer()
      await request(server).get(url).expect(401)
      await request(server).get(url).set('Cookie', `${ACCESS_COOKIE}=invalid`).expect(401)
    })

    it('groups receipts by merchant and sorts the breakdown', async () => {
      const { agent, userId } = await registerAgent(app)
      const lidl = await seedMerchant(userId, '  LIDL  Center ')
      const alpha = await seedMerchant(userId, 'Alpha')
      const zed = await seedMerchant(userId, 'Zed')
      const zero = await seedMerchant(userId, 'Zero')
      const foreign = await seedMerchant(userId, 'Foreign')
      const base = { userId, purchasedAt: '2026-08-10' }

      await seedReceipt({
        ...base,
        purchasedAt: '2026-08-01',
        totalMinor: 1000,
        merchantId: lidl.id,
        items: [{ slug: 'groceries', totalPriceMinor: 700 }],
      })
      await seedReceipt({
        ...base,
        purchasedAt: '2026-08-31',
        totalMinor: 1000,
        merchantId: lidl.id,
        status: 'ARCHIVED',
      })
      await seedReceipts([
        { ...base, totalMinor: 500, merchantId: null },
        { ...base, totalMinor: 500, merchantId: null, status: 'ARCHIVED' },
        { ...base, totalMinor: 1000, merchantId: zed.id },
        { ...base, totalMinor: 1000, merchantId: alpha.id },
        { ...base, totalMinor: 0, merchantId: zero.id },
        { ...base, totalMinor: 9000, purchasedAt: '2026-07-31', merchantId: lidl.id },
        { ...base, totalMinor: 9000, purchasedAt: '2026-09-01', merchantId: null },
        { ...base, totalMinor: 9000, currency: 'EUR', merchantId: lidl.id },
        { ...base, totalMinor: 9000, currency: 'EUR', merchantId: foreign.id },
        { ...base, totalMinor: 9000, currency: 'USD', merchantId: null },
        ...[lidl.id, null].flatMap((merchantId) => [
          { ...base, totalMinor: 9000, merchantId, status: 'DRAFT' as const },
          { ...base, totalMinor: 9000, merchantId, deletedAt: new Date('2026-08-20T00:00:00Z') },
        ]),
      ])

      const res = await agent.get(url + range + '&period=today&granularity=month').expect(200)
      const parsed = AnalyticsByMerchantSchema.strict().parse(res.body)
      expect(parsed).toEqual({
        currency: 'BYN',
        totalMinor: 5000,
        items: [
          { merchantId: lidl.id, name: '  LIDL  Center ', amountMinor: 2000, share: 0.4 },
          { merchantId: alpha.id, name: 'Alpha', amountMinor: 1000, share: 0.2 },
          { merchantId: zed.id, name: 'Zed', amountMinor: 1000, share: 0.2 },
          { merchantId: null, name: null, amountMinor: 1000, share: 0.2 },
        ],
        excludedCurrencies: [
          { currency: 'EUR', receiptCount: 2 },
          { currency: 'USD', receiptCount: 1 },
        ],
      })
      expect(parsed.items.reduce((sum, item) => sum + item.amountMinor, 0)).toBe(parsed.totalMinor)
      const summary = await agent.get('/api/v1/analytics/summary' + range).expect(200)
      expect(parsed.totalMinor).toBe(summary.body.totalMinor)
    })

    it('isolates users with merchants of the same name', async () => {
      const a = await registerAgent(app)
      const b = await registerAgent(app)
      for (const [user, totalMinor] of [
        [a, 300],
        [b, 900],
      ] as const) {
        const merchant = await seedMerchant(user.userId, 'LIDL')
        await seedReceipts([
          { userId: user.userId, purchasedAt: '2026-08-10', totalMinor, merchantId: merchant.id },
          { userId: user.userId, purchasedAt: '2026-08-10', totalMinor, merchantId: null },
        ])
        const res = await user.agent.get(url + range).expect(200)
        expect(AnalyticsByMerchantSchema.parse(res.body)).toEqual({
          currency: 'BYN',
          totalMinor: totalMinor * 2,
          items: [
            { merchantId: merchant.id, name: 'LIDL', amountMinor: totalMinor, share: 0.5 },
            { merchantId: null, name: null, amountMinor: totalMinor, share: 0.5 },
          ],
          excludedCurrencies: [],
        })
      }

      const merchant = await seedMerchant(a.userId, 'Deleted')
      await getTestPrisma().merchant.update({
        where: { id: merchant.id },
        data: { deletedAt: new Date() },
      })
      await seedReceipt({
        userId: a.userId,
        purchasedAt: '2026-09-01',
        totalMinor: 300,
        merchantId: merchant.id,
      })
      const deleted = await a.agent.get(url + '?from=2026-09-01&to=2026-09-01').expect(200)
      expect(deleted.body.items).toEqual([
        { merchantId: merchant.id, name: 'Deleted', amountMinor: 300, share: 1 },
      ])

      const empty = await a.agent.get(url + '?from=2026-10-01&to=2026-10-31').expect(200)
      expect(empty.body).toEqual({
        currency: 'BYN',
        totalMinor: 0,
        items: [],
        excludedCurrencies: [],
      })
      const invalid = await a.agent.get(url + '?from=2026-08-31&to=2026-08-01').expect(422)
      expect(invalid.body.code).toBe('VALIDATION_FAILED')
    })

    it('resolves named and default periods in the user timezone', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-31T22:30:00.000Z') })
      for (const [timezone, day] of [
        ['Europe/Minsk', '2027-01-01'],
        ['America/Los_Angeles', '2026-12-31'],
      ] as const) {
        const { agent, userId } = await registerAgent(app, { timezone })
        await seedReceipt({ userId, purchasedAt: '2027-01-01', totalMinor: 100 })
        await seedReceipt({ userId, purchasedAt: '2026-12-31', totalMinor: 200 })
        for (const query of ['?period=today', '']) {
          const res = await agent.get(url + query).expect(200)
          const totalMinor = day === '2027-01-01' ? 100 : 200
          expect(res.body).toEqual({
            currency: 'BYN',
            totalMinor,
            items: [{ merchantId: null, name: null, amountMinor: totalMinor, share: 1 }],
            excludedCurrencies: [],
          })
        }
      }
    })
  })
})
