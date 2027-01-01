import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'
import { todayInTimeZone } from './period'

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

describe('analytics integration', () => {
  let app: INestApplication

  beforeAll(async () => {
    await ensureSystemCategories()
    app = await createTestApp()
  })

  afterEach(async () => {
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
  })

  it('validates analytics query parameters', async () => {
    const { agent } = await registerAgent(app)

    await agent.get('/api/v1/analytics/summary?from=2026-08-01').expect(422)
    await agent.get('/api/v1/analytics/summary?from=2026-08-10&to=2026-08-01').expect(422)
    await agent.get('/api/v1/analytics/summary?from=2025-01-01&to=2026-12-31').expect(422)
    await agent.get('/api/v1/analytics/summary?period=decade').expect(422)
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
})
