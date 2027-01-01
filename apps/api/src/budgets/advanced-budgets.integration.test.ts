import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { todayInTimeZone } from '../analytics/period'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'
import { budgetPeriodRange, previousBudgetPeriodRange } from './advanced-budget-period'

function uniquePassword(): string {
  return `Tst-${randomUUID().slice(0, 12)}!9Xk`
}

async function registerAgent(app: INestApplication, baseCurrency = 'BYN') {
  const agent = request.agent(app.getHttpServer())
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      email: `budget-${randomUUID()}@example.com`,
      password: uniquePassword(),
      timezone: 'Europe/Minsk',
      baseCurrency,
    })
    .expect(201)
  return { agent, userId: res.body.id as string }
}

async function seedReceipt(input: {
  userId: string
  purchasedAt: string
  totalMinor: number
  currency?: string
  merchantName?: string
  status?: 'DRAFT' | 'CONFIRMED' | 'ARCHIVED'
  items?: Array<{ slug?: string | null; totalPriceMinor: number }>
}) {
  const prisma = getTestPrisma()
  const categories = await prisma.category.findMany({ where: { userId: null, isSystem: true } })
  const bySlug = new Map(categories.map((c) => [c.slug, c.id]))

  let merchantId: string | null = null
  if (input.merchantName) {
    const normalizedName = input.merchantName.trim().toLowerCase().replace(/\s+/g, ' ')
    const merchant = await prisma.merchant.upsert({
      where: { userId_normalizedName: { userId: input.userId, normalizedName } },
      create: { userId: input.userId, name: input.merchantName, normalizedName },
      update: {},
    })
    merchantId = merchant.id
  }

  return prisma.receipt.create({
    data: {
      userId: input.userId,
      merchantId,
      purchasedAt: new Date(`${input.purchasedAt}T00:00:00.000Z`),
      currency: input.currency ?? 'BYN',
      totalMinor: input.totalMinor,
      status: input.status ?? 'CONFIRMED',
      processingStatus: 'COMPLETED',
      entryMode: 'MANUAL',
      items: {
        create: (input.items ?? []).map((item, position) => ({
          position,
          name: `Item ${position}`,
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

describe('advanced budgets integration', () => {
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

  it('rejects unauthenticated requests to all budget endpoints', async () => {
    const server = app.getHttpServer()
    const id = randomUUID()
    await request(server).get('/api/v1/budgets/advanced').expect(401)
    await request(server).post('/api/v1/budgets/advanced').send({}).expect(401)
    await request(server).put(`/api/v1/budgets/advanced/${id}`).send({}).expect(401)
    await request(server).delete(`/api/v1/budgets/advanced/${id}`).expect(401)
    await request(server).get('/api/v1/budgets/advanced/alerts').expect(401)
    await request(server).post('/api/v1/budgets/advanced/alerts/dismiss').send({}).expect(401)
    await request(server).get('/api/v1/budgets/advanced/settings').expect(401)
    await request(server).put('/api/v1/budgets/advanced/settings').send({}).expect(401)
    await request(server).get('/api/v1/budgets/advanced/stores').expect(401)
  })

  it('creates, lists, updates and deletes budgets across scopes', async () => {
    const { agent } = await registerAgent(app)

    const total = await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'Общий', scope: 'total', period: 'month', limitMinor: 50000 })
      .expect(201)

    const categories = await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Еда',
        scope: 'categories',
        period: 'week',
        limitMinor: 15000,
        categories: ['groceries', 'restaurants'],
        warningPercent: 75,
      })
      .expect(201)

    const store = await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Озон',
        scope: 'store',
        period: 'quarter',
        limitMinor: 30000,
        store: 'Ozon',
        storeMatch: 'exact',
      })
      .expect(201)

    expect(store.body).toMatchObject({
      scope: 'store',
      store: 'Ozon',
      storeMatch: 'exact',
      currency: 'BYN',
    })

    const listed = await agent.get('/api/v1/budgets/advanced').expect(200)
    expect(listed.body.items).toHaveLength(3)

    const updated = await agent
      .put(`/api/v1/budgets/advanced/${total.body.id}`)
      .send({
        name: 'Общий обновлённый',
        scope: 'total',
        period: 'year',
        limitMinor: 600000,
        rollover: true,
      })
      .expect(200)
    expect(updated.body).toMatchObject({
      id: total.body.id,
      name: 'Общий обновлённый',
      period: 'year',
      limitMinor: 600000,
      rollover: true,
    })

    await agent.delete(`/api/v1/budgets/advanced/${categories.body.id}`).expect(204)
    const afterDelete = await agent.get('/api/v1/budgets/advanced').expect(200)
    expect(afterDelete.body.items).toHaveLength(2)
  })

  it('rejects invalid budget inputs with VALIDATION_FAILED details', async () => {
    const { agent } = await registerAgent(app)

    const emptyCats = await agent
      .post('/api/v1/budgets/advanced')
      .send({ scope: 'categories', period: 'month', limitMinor: 10000, categories: [] })
      .expect(422)
    expect(emptyCats.body.code).toBe('VALIDATION_FAILED')
    expect(emptyCats.body.details.categories).toBeDefined()

    const dupCats = await agent
      .post('/api/v1/budgets/advanced')
      .send({
        scope: 'categories',
        period: 'month',
        limitMinor: 10000,
        categories: ['groceries', 'groceries'],
      })
      .expect(422)
    expect(dupCats.body.code).toBe('VALIDATION_FAILED')

    const noStore = await agent
      .post('/api/v1/budgets/advanced')
      .send({ scope: 'store', period: 'month', limitMinor: 10000, store: '   ' })
      .expect(422)
    expect(noStore.body.code).toBe('VALIDATION_FAILED')
    expect(noStore.body.details.store).toBeDefined()
  })

  it('returns 404 for malformed or missing budget ids on update and 204 on idempotent delete', async () => {
    const { agent } = await registerAgent(app)

    await agent
      .put('/api/v1/budgets/advanced/not-a-uuid')
      .send({ scope: 'total', period: 'month', limitMinor: 10000 })
      .expect(404)

    await agent
      .put(`/api/v1/budgets/advanced/${randomUUID()}`)
      .send({ scope: 'total', period: 'month', limitMinor: 10000 })
      .expect(404)

    await agent.delete('/api/v1/budgets/advanced/not-a-uuid').expect(404)
    await agent.delete(`/api/v1/budgets/advanced/${randomUUID()}`).expect(204)
  })

  it('isolates budgets and alerts between users', async () => {
    const userA = await registerAgent(app)
    const userB = await registerAgent(app)

    const created = await userA.agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'A', scope: 'total', period: 'month', limitMinor: 10000 })
      .expect(201)

    const listB = await userB.agent.get('/api/v1/budgets/advanced').expect(200)
    expect(listB.body.items).toEqual([])

    await userB.agent
      .put(`/api/v1/budgets/advanced/${created.body.id}`)
      .send({ name: 'Hijack', scope: 'total', period: 'month', limitMinor: 1 })
      .expect(404)

    await userB.agent
      .post('/api/v1/budgets/advanced/alerts/dismiss')
      .send({ budgetId: created.body.id, periodFrom: '2026-11-01', level: 'warning' })
      .expect(404)

    await userB.agent.delete(`/api/v1/budgets/advanced/${created.body.id}`).expect(204)
    const listA = await userA.agent.get('/api/v1/budgets/advanced').expect(200)
    expect(listA.body.items).toHaveLength(1)
  })

  it('computes spentMinor for total, categories and store budgets', async () => {
    const { agent, userId } = await registerAgent(app)
    const today = todayInTimeZone('Europe/Minsk')

    await seedReceipt({
      userId,
      purchasedAt: today,
      totalMinor: 1000,
      merchantName: 'OZON Маркет',
      items: [
        { slug: 'groceries', totalPriceMinor: 600 },
        { slug: 'transport', totalPriceMinor: 300 },
      ],
    })
    await seedReceipt({
      userId,
      purchasedAt: today,
      totalMinor: 500,
      merchantName: 'Евроопт',
      items: [{ slug: 'health', totalPriceMinor: 500 }],
    })

    await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'Total', scope: 'total', period: 'month', limitMinor: 5000 })
      .expect(201)
    await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Cat',
        scope: 'categories',
        period: 'month',
        limitMinor: 5000,
        categories: ['groceries', 'uncategorized'],
      })
      .expect(201)
    await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Ozon contains',
        scope: 'store',
        period: 'month',
        limitMinor: 5000,
        store: 'ozon',
        storeMatch: 'contains',
      })
      .expect(201)
    await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Ozon exact',
        scope: 'store',
        period: 'month',
        limitMinor: 5000,
        store: 'ozon',
        storeMatch: 'exact',
      })
      .expect(201)

    const list = await agent.get('/api/v1/budgets/advanced').expect(200)
    const spentByName = Object.fromEntries(
      list.body.items.map((item: { budget: { name: string }; spentMinor: number }) => [
        item.budget.name,
        item.spentMinor,
      ]),
    )
    expect(spentByName).toEqual({
      Total: 1500,
      Cat: 700,
      'Ozon contains': 1000,
      'Ozon exact': 0,
    })
  })

  it('prorates limits for a custom range query and rejects invalid ranges', async () => {
    const { agent, userId } = await registerAgent(app)

    await seedReceipt({ userId, purchasedAt: '2026-11-03', totalMinor: 2000 })
    await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'Month', scope: 'total', period: 'month', limitMinor: 30000 })
      .expect(201)

    const custom = await agent
      .get('/api/v1/budgets/advanced?from=2026-11-01&to=2026-11-07')
      .expect(200)
    expect(custom.body.reportPeriod).toBeNull()
    expect(custom.body.items[0]).toMatchObject({
      spentMinor: 2000,
      matchesPeriod: false,
      rolloverMinor: 0,
      effectiveLimitMinor: 7000,
    })

    await agent.get('/api/v1/budgets/advanced?from=2026-11-10&to=2026-11-01').expect(422)
    await agent.get('/api/v1/budgets/advanced?from=2026-11-01').expect(422)
  })

  it('carries rollover from the previous period when budget existed earlier', async () => {
    const { agent, userId } = await registerAgent(app)
    const today = todayInTimeZone('Europe/Minsk')
    const current = budgetPeriodRange('month', today)
    const previous = previousBudgetPeriodRange('month', current)

    const created = await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Rollover',
        scope: 'total',
        period: 'month',
        limitMinor: 10000,
        rollover: true,
      })
      .expect(201)

    await getTestPrisma().advancedBudget.update({
      where: { id: created.body.id as string },
      data: { createdAt: new Date(`${previous.from}T00:00:00.000Z`) },
    })

    await seedReceipt({ userId, purchasedAt: previous.from, totalMinor: 6000 })
    await seedReceipt({ userId, purchasedAt: current.from, totalMinor: 2500 })

    const list = await agent.get('/api/v1/budgets/advanced').expect(200)
    expect(list.body.items[0]).toMatchObject({
      spentMinor: 2500,
      rolloverMinor: 4000,
      effectiveLimitMinor: 14000,
      matchesPeriod: true,
    })
  })

  it('returns warning and over alerts and excludes ok budgets', async () => {
    const { agent, userId } = await registerAgent(app)
    const today = todayInTimeZone('Europe/Minsk')

    await seedReceipt({ userId, purchasedAt: today, totalMinor: 8500 })

    await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'OK', scope: 'total', period: 'month', limitMinor: 20000, warningPercent: 80 })
      .expect(201)
    await agent
      .post('/api/v1/budgets/advanced')
      .send({
        name: 'Warn',
        scope: 'total',
        period: 'month',
        limitMinor: 10000,
        warningPercent: 80,
      })
      .expect(201)
    await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'Over', scope: 'total', period: 'month', limitMinor: 5000, warningPercent: 80 })
      .expect(201)

    const alerts = await agent.get('/api/v1/budgets/advanced/alerts').expect(200)
    expect(
      alerts.body.items.map((a: { name: string; level: string }) => [a.name, a.level]),
    ).toEqual([
      ['Warn', 'warning'],
      ['Over', 'over'],
    ])
  })

  it('dismisses an alert idempotently and validates dismiss body', async () => {
    const { agent, userId } = await registerAgent(app)
    const today = todayInTimeZone('Europe/Minsk')

    await seedReceipt({ userId, purchasedAt: today, totalMinor: 9000 })
    await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'Over', scope: 'total', period: 'month', limitMinor: 5000 })
      .expect(201)

    const before = await agent.get('/api/v1/budgets/advanced/alerts').expect(200)
    expect(before.body.items).toHaveLength(1)
    const alert = before.body.items[0]

    const payload = {
      budgetId: alert.budgetId,
      periodFrom: alert.period.from,
      level: alert.level,
    }
    await agent.post('/api/v1/budgets/advanced/alerts/dismiss').send(payload).expect(204)
    await agent.post('/api/v1/budgets/advanced/alerts/dismiss').send(payload).expect(204)

    const after = await agent.get('/api/v1/budgets/advanced/alerts').expect(200)
    expect(after.body.items).toEqual([])

    await agent
      .post('/api/v1/budgets/advanced/alerts/dismiss')
      .send({ budgetId: 'bad', periodFrom: '2026-11-01', level: 'ok' })
      .expect(422)
  })

  it('returns default budget settings and saves updates', async () => {
    const { agent } = await registerAgent(app)

    const initial = await agent.get('/api/v1/budgets/advanced/settings').expect(200)
    expect(initial.body).toEqual({ view: 'compact' })

    const updated = await agent
      .put('/api/v1/budgets/advanced/settings')
      .send({ view: 'detailed' })
      .expect(200)
    expect(updated.body).toEqual({ view: 'detailed' })

    const persisted = await agent.get('/api/v1/budgets/advanced/settings').expect(200)
    expect(persisted.body).toEqual({ view: 'detailed' })

    await agent.put('/api/v1/budgets/advanced/settings').send({ view: 'grid' }).expect(422)
  })

  it('lists known stores ordered by confirmed receipt count and isolated per user', async () => {
    const userA = await registerAgent(app)
    const userB = await registerAgent(app)

    await seedReceipt({
      userId: userA.userId,
      purchasedAt: '2026-08-01',
      totalMinor: 100,
      merchantName: 'Евроопт',
    })
    await seedReceipt({
      userId: userA.userId,
      purchasedAt: '2026-08-02',
      totalMinor: 200,
      merchantName: 'Евроопт',
    })
    await seedReceipt({
      userId: userA.userId,
      purchasedAt: '2026-08-03',
      totalMinor: 300,
      merchantName: 'Соседи',
    })
    await seedReceipt({
      userId: userA.userId,
      purchasedAt: '2026-08-04',
      totalMinor: 400,
      merchantName: 'Черновик',
      status: 'DRAFT',
    })
    await seedReceipt({
      userId: userB.userId,
      purchasedAt: '2026-08-05',
      totalMinor: 500,
      merchantName: 'Чужой магазин',
    })

    const storesA = await userA.agent.get('/api/v1/budgets/advanced/stores').expect(200)
    expect(storesA.body.items).toEqual([
      { name: 'Евроопт', receiptCount: 2 },
      { name: 'Соседи', receiptCount: 1 },
      { name: 'Черновик', receiptCount: 0 },
    ])
  })

  it('cascades dismissed alerts when deleting a budget', async () => {
    const { agent, userId } = await registerAgent(app)
    const today = todayInTimeZone('Europe/Minsk')

    await seedReceipt({ userId, purchasedAt: today, totalMinor: 9000 })
    const budget = await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'DeleteMe', scope: 'total', period: 'month', limitMinor: 5000 })
      .expect(201)

    const alerts = await agent.get('/api/v1/budgets/advanced/alerts').expect(200)
    await agent
      .post('/api/v1/budgets/advanced/alerts/dismiss')
      .send({
        budgetId: budget.body.id,
        periodFrom: alerts.body.items[0].period.from,
        level: 'over',
      })
      .expect(204)

    await agent.delete(`/api/v1/budgets/advanced/${budget.body.id}`).expect(204)
    const remaining = await getTestPrisma().advancedBudgetAlert.count({
      where: { budgetId: budget.body.id as string },
    })
    expect(remaining).toBe(0)
  })
})
