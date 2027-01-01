import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import type { AdvancedBudgetList, ReceiptListResponse } from '@receipt-tracker/contracts'
import request from 'supertest'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { todayInTimeZone } from '../analytics/period'
import { loadEnv } from '../config/env.schema'
import { MockExtractor } from '../extraction/mock.extractor'
import { ProcessingStatus, ReceiptStatus, type Prisma } from '../generated/prisma'
import { ExtractionCache } from '../processing/extraction-cache'
import { createProcessingOrchestrator } from '../processing/processing.orchestrator'
import { StorageService } from '../storage/storage.service'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'

describe('receipt deletion integration', () => {
  let app: INestApplication
  let image: Buffer
  let groceryId: string
  const users: { agent: ReturnType<typeof request.agent>; userId: string }[] = []
  const prisma = getTestPrisma()
  const today = todayInTimeZone('UTC')
  let storage: StorageService

  beforeAll(async () => {
    await resetTestData()
    await ensureSystemCategories()
    app = await createTestApp()
    storage = new StorageService(loadEnv())
    image = await sharp({
      create: { width: 480, height: 640, channels: 3, background: { r: 240, g: 240, b: 240 } },
    })
      .jpeg()
      .toBuffer()
    groceryId = (
      await prisma.category.findFirstOrThrow({ where: { slug: 'groceries', userId: null } })
    ).id
    for (let i = 0; i < 2; i++) {
      const agent = request.agent(app.getHttpServer())
      const res = await agent
        .post('/api/v1/auth/register')
        .send({
          email: `delete-${randomUUID()}@example.com`,
          password: 'test-password-123',
          timezone: 'UTC',
          baseCurrency: 'BYN',
        })
        .expect(201)
      users.push({ agent, userId: res.body.id as string })
    }
  })

  afterAll(async () => {
    await resetTestData()
    storage.onModuleDestroy()
    await app.close()
    await disconnectTestPrisma()
  })

  async function upload(user = 0) {
    const res = await users[user]!.agent.post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .attach('file', image, 'receipt.jpg')
      .expect(202)
    expect(res.body.duplicate).toBe(false)
    return prisma.receipt.findUniqueOrThrow({
      where: { id: res.body.receiptId as string },
      include: { jobs: true },
    })
  }

  function seed(
    data: Pick<
      Partial<Prisma.ReceiptUncheckedCreateInput>,
      'merchantId' | 'totalMinor' | 'status' | 'processingStatus'
    > = {},
    user = 0,
  ) {
    return prisma.receipt.create({
      data: {
        userId: users[user]!.userId,
        currency: 'BYN',
        purchasedAt: new Date(today),
        totalMinor: 100,
        status: 'CONFIRMED',
        processingStatus: 'COMPLETED',
        ...data,
        items: {
          create: {
            position: 0,
            name: data.totalMinor ? 'Хлеб' : 'Молоко',
            totalPriceMinor: data.totalMinor ?? 100,
            categoryId: data.totalMinor ? null : groceryId,
          },
        },
      },
      include: { items: true },
    })
  }

  it('requires authentication and isolates users', async () => {
    const receipt = await seed({}, 1)
    await request(app.getHttpServer()).delete(`/api/v1/receipts/${receipt.id}`).expect(401)
    const missing = await users[0]!.agent.delete(`/api/v1/receipts/${randomUUID()}`).expect(404)
    const foreign = await users[0]!.agent.delete(`/api/v1/receipts/${receipt.id}`).expect(404)
    const body = ({ requestId: _requestId, ...rest }: Record<string, unknown>) => rest
    expect(body(foreign.body)).toEqual(body(missing.body))
    expect(
      (await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).deletedAt,
    ).toBeNull()

    await users[1]!.agent.delete(`/api/v1/receipts/${receipt.id}`).expect(204)
    await prisma.receipt.update({
      where: { id: receipt.id },
      data: { deletedAt: new Date('2026-01-01T00:00:00Z') },
    })
    const repeated = await users[1]!.agent.delete(`/api/v1/receipts/${receipt.id}`).expect(404)
    expect(body(repeated.body)).toEqual(body(missing.body))
    expect(
      (await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).deletedAt,
    ).toEqual(new Date('2026-01-01T00:00:00Z'))
  })

  it('preserves the receipt, items and files and allows uploading the same file again', async () => {
    const { agent } = users[0]!
    const receipt = await upload()
    await prisma.receiptItem.create({
      data: { receiptId: receipt.id, position: 0, name: 'Хлеб', totalPriceMinor: 100 },
    })
    const before = await prisma.receipt.findUniqueOrThrow({
      where: { id: receipt.id },
      include: { items: true },
    })
    const files = await Promise.all([
      storage.getObject(receipt.imageKey!),
      storage.getObject(receipt.thumbnailKey!),
    ])
    const start = Date.now()
    const res = await agent.delete(`/api/v1/receipts/${receipt.id}`).expect(204)
    expect(res.text).toBe('')

    const after = await prisma.receipt.findUniqueOrThrow({
      where: { id: receipt.id },
      include: { items: true },
    })
    expect(after.deletedAt!.getTime()).toBeGreaterThanOrEqual(start)
    expect(after.deletedAt!.getTime()).toBeLessThanOrEqual(Date.now())
    expect(after).toEqual({ ...before, deletedAt: after.deletedAt, updatedAt: after.updatedAt })

    const again = await upload()
    expect(again.id).not.toBe(receipt.id)
    expect(again.imageKey).not.toBe(receipt.imageKey)
    expect(again.thumbnailKey).not.toBe(receipt.thumbnailKey)
    for (const row of [receipt, again]) {
      expect(
        await Promise.all([storage.getObject(row.imageKey!), storage.getObject(row.thumbnailKey!)]),
      ).toEqual(files)
    }
    await agent.delete(`/api/v1/receipts/${again.id}`).expect(204)
  })

  it('hides deleted receipts from history, analytics and budgets', async () => {
    const { agent, userId } = users[0]!
    const merchant = await prisma.merchant.create({
      data: { userId, name: 'Северный Магазин', normalizedName: 'северный магазин' },
    })
    const removed = await seed({ merchantId: merchant.id })
    const kept = await seed({ totalMinor: 50 })
    await agent
      .post('/api/v1/budgets/advanced')
      .send({ name: 'Общий', scope: 'total', period: 'month', limitMinor: 50000 })
      .expect(201)

    const queries: Record<string, string>[] = [
      {},
      { status: 'CONFIRMED' },
      { processingStatus: 'COMPLETED' },
      { merchantId: merchant.id },
      { categoryId: 'groceries' },
      { search: 'северный' },
      { search: 'молоко' },
      { from: today, to: today },
    ]
    async function ids(query: Record<string, string>) {
      const res = await agent.get('/api/v1/receipts').query(query).expect(200)
      return (res.body as ReceiptListResponse).items.map((item) => item.id).sort()
    }
    async function totals() {
      const analytics = await agent
        .get('/api/v1/analytics/overview')
        .query({ from: today, to: today })
        .expect(200)
      const budgets = await agent.get('/api/v1/budgets/advanced').expect(200)
      return {
        analytics: analytics.body.summary.totalMinor as number,
        budget: (budgets.body as AdvancedBudgetList).items[0]!.spentMinor,
      }
    }

    for (const query of queries) expect(await ids(query)).toContain(removed.id)
    expect(await totals()).toEqual({ analytics: 150, budget: 150 })

    await agent.delete(`/api/v1/receipts/${removed.id}`).expect(204)

    for (const query of queries) {
      const remaining = await ids(query)
      expect(remaining).not.toContain(removed.id)
    }
    expect(await ids({})).toEqual([kept.id])
    expect(await totals()).toEqual({ analytics: 50, budget: 50 })

    const path = `/api/v1/receipts/${removed.id}`
    await agent.get(path).expect(404)
    await agent.get(`${path}/processing`).expect(404)
    await agent.patch(path).send({ note: 'changed' }).expect(404)
    await agent.post(`${path}/confirm`).expect(404)
    await agent.post(`${path}/reprocess`).expect(404)
  })

  it('deletes receipts in any status and processing state', async () => {
    for (const status of Object.values(ReceiptStatus)) {
      for (const processingStatus of Object.values(ProcessingStatus)) {
        const receipt = await seed({ status, processingStatus }, 1)
        await users[1]!.agent.delete(`/api/v1/receipts/${receipt.id}`).expect(204)
        expect(
          (await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } })).deletedAt,
        ).toBeInstanceOf(Date)
      }
    }
  })

  it('keeps a receipt deleted when background processing finishes afterwards', async () => {
    const { agent, userId } = users[1]!
    const receipt = await upload(1)
    const env = loadEnv()
    const cache = new ExtractionCache(env)
    const mock = new MockExtractor()
    const orchestrator = createProcessingOrchestrator({
      prisma,
      storage,
      env,
      cache,
      extractor: {
        kind: 'mock',
        async extract(input) {
          await agent.delete(`/api/v1/receipts/${receipt.id}`).expect(204)
          return mock.extract(input)
        },
      },
    })
    const data = { receiptId: receipt.id, userId, requestId: receipt.jobs[0]!.requestId }
    try {
      await orchestrator.process(data)
    } finally {
      cache.close()
    }
    const after = await prisma.receipt.findUniqueOrThrow({ where: { id: receipt.id } })
    expect(after.processingStatus).toBe('COMPLETED')
    expect(after.deletedAt).toBeInstanceOf(Date)
    const job = await prisma.processingJob.findUniqueOrThrow({ where: { id: receipt.jobs[0]!.id } })
    expect((await storage.getObject(job.rawResultKey!)).length).toBeGreaterThan(0)
    await agent.get(`/api/v1/receipts/${receipt.id}`).expect(404)
  })
})
