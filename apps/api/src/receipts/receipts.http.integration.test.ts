import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import Redis from 'ioredis'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'
import { createWorkerDeps } from '../worker/create-worker-deps'

function uniquePassword(): string {
  return `Tst-${randomUUID().slice(0, 12)}!9Xk`
}

async function registerAgent(app: INestApplication, baseCurrency = 'BYN') {
  const agent = request.agent(app.getHttpServer())
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      email: `rcpt-${randomUUID()}@example.com`,
      password: uniquePassword(),
      timezone: 'Europe/Minsk',
      baseCurrency,
    })
    .expect(201)
  return { agent, userId: res.body.id as string }
}

async function uploadAndProcess(agent: ReturnType<typeof request.agent>, image: Buffer) {
  const upload = await agent
    .post('/api/v1/receipts/upload')
    .set('Idempotency-Key', randomUUID())
    .attach('file', image, 'receipt.jpg')
    .expect(202)

  const receiptId = upload.body.receiptId as string
  const prisma = getTestPrisma()
  const receipt = await prisma.receipt.findUniqueOrThrow({ where: { id: receiptId } })
  const job = await prisma.processingJob.findFirstOrThrow({ where: { receiptId } })

  const { orchestrator } = createWorkerDeps()
  await orchestrator.process({
    receiptId,
    userId: receipt.userId,
    requestId: job.requestId,
  })

  return receiptId
}

let testImage: Buffer

describe('receipts HTTP integration', () => {
  let app: INestApplication

  beforeAll(async () => {
    testImage = await sharp({
      create: {
        width: 480,
        height: 640,
        channels: 3,
        background: { r: 235, g: 235, b: 235 },
      },
    })
      .jpeg()
      .toBuffer()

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

  it('rejects unauthenticated requests to all receipt endpoints', async () => {
    const id = randomUUID()
    const server = app.getHttpServer()

    await request(server).get('/api/v1/receipts').expect(401)
    await request(server).get(`/api/v1/receipts/${id}`).expect(401)
    await request(server).get(`/api/v1/receipts/${id}/processing`).expect(401)
    await request(server).patch(`/api/v1/receipts/${id}`).send({}).expect(401)
    await request(server).post(`/api/v1/receipts/${id}/confirm`).expect(401)
    await request(server).post(`/api/v1/receipts/${id}/reprocess`).expect(401)
    await request(server)
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .expect(401)
  })

  it('rejects upload with missing or non-UUID Idempotency-Key', async () => {
    const { agent } = await registerAgent(app)

    const missing = await agent
      .post('/api/v1/receipts/upload')
      .attach('file', testImage, 'receipt.jpg')
      .expect(422)
    expect(missing.body.code).toBe('VALIDATION_FAILED')

    const invalid = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', 'not-a-uuid')
      .attach('file', testImage, 'receipt.jpg')
      .expect(422)
    expect(invalid.body.code).toBe('VALIDATION_FAILED')
  })

  it('rejects SCAN upload without a file', async () => {
    const { agent } = await registerAgent(app)

    const response = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .expect(400)

    expect(response.body.code).toBe('RECEIPT_FILE_MISSING')
  })

  it('rejects upload with invalid entryMode', async () => {
    const { agent } = await registerAgent(app)

    const response = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'UNKNOWN')
      .expect(422)

    expect(response.body.code).toBe('VALIDATION_FAILED')
  })

  it('rejects unsupported file signature with 415', async () => {
    const { agent } = await registerAgent(app)
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20)])

    const response = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .attach('file', pdf, 'doc.pdf')
      .expect(415)

    expect(response.body.code).toBe('RECEIPT_FILE_TYPE_UNSUPPORTED')
  })

  it('rejects tiny invalid image with RECEIPT_IMAGE_INVALID', async () => {
    const { agent } = await registerAgent(app)

    const response = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .attach('file', Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'tiny.jpg')
      .expect(422)

    expect(response.body.code).toBe('RECEIPT_IMAGE_INVALID')
  })

  it('rejects idempotency key reused by another user', async () => {
    const userA = await registerAgent(app)
    const userB = await registerAgent(app)
    const sharedKey = randomUUID()

    await userA.agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', sharedKey)
      .field('entryMode', 'MANUAL')
      .expect(202)

    const conflict = await userB.agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', sharedKey)
      .field('entryMode', 'MANUAL')
      .expect(409)

    expect(conflict.body.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('enforces hourly upload rate limit', async () => {
    const { agent, userId } = await registerAgent(app)
    const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 })
    try {
      await redis.set(`upload:user:${userId}`, '30', 'EX', 3600)
    } finally {
      redis.disconnect()
    }

    const response = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'MANUAL')
      .expect(429)

    expect(response.body.code).toBe('RATE_LIMIT_EXCEEDED')
  })

  it('lists user receipts with itemCount and excludes soft-deleted ones', async () => {
    const { agent } = await registerAgent(app)

    const r1 = await uploadAndProcess(agent, testImage)
    const manual = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'MANUAL')
      .expect(202)
    const r2 = manual.body.receiptId as string

    await agent
      .patch(`/api/v1/receipts/${r2}`)
      .send({ purchasedAt: '2026-08-20', totalMinor: 1500 })
      .expect(200)

    const deleted = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'MANUAL')
      .expect(202)
    await getTestPrisma().receipt.update({
      where: { id: deleted.body.receiptId as string },
      data: { deletedAt: new Date() },
    })

    const list = await agent.get('/api/v1/receipts').expect(200)
    expect(list.body.items).toHaveLength(2)
    const byId = new Map<string, { itemCount: number }>(
      list.body.items.map((item: { id: string; itemCount: number }) => [item.id, item]),
    )
    expect(byId.get(r1)?.itemCount).toBe(2)
    expect(byId.get(r2)?.itemCount).toBe(0)
  })

  it('isolates receipts between users across all endpoints', async () => {
    const userA = await registerAgent(app)
    const userB = await registerAgent(app)

    const receiptId = await uploadAndProcess(userA.agent, testImage)

    const listB = await userB.agent.get('/api/v1/receipts').expect(200)
    expect(listB.body.items).toHaveLength(0)

    await userB.agent.get(`/api/v1/receipts/${receiptId}`).expect(404)
    await userB.agent.get(`/api/v1/receipts/${receiptId}/processing`).expect(404)
    await userB.agent.patch(`/api/v1/receipts/${receiptId}`).send({ note: 'hijack' }).expect(404)
    await userB.agent.post(`/api/v1/receipts/${receiptId}/confirm`).expect(404)
    await userB.agent.post(`/api/v1/receipts/${receiptId}/reprocess`).expect(404)
  })

  it('returns 404 for nonexistent receipt id', async () => {
    const { agent } = await registerAgent(app)
    const missingId = randomUUID()

    const res = await agent.get(`/api/v1/receipts/${missingId}`).expect(404)
    expect(res.body.code).toBe('NOT_FOUND')
  })

  it('patches items list, clears merchant when null, and updates fieldSources', async () => {
    const { agent } = await registerAgent(app)
    const receiptId = await uploadAndProcess(agent, testImage)

    const patched = await agent
      .patch(`/api/v1/receipts/${receiptId}`)
      .send({
        merchantName: null,
        purchasedAt: '2026-09-10',
        purchasedTime: '18:15',
        totalMinor: 900,
        items: [
          {
            name: 'Кофе',
            lineType: 'ITEM',
            quantity: '1',
            unit: 'PCS',
            unitPriceMinor: 900,
            totalPriceMinor: 900,
            categoryId: 'restaurants',
          },
        ],
      })
      .expect(200)

    expect(patched.body.merchant).toBeNull()
    expect(patched.body.purchasedAt).toBe('2026-09-10')
    expect(patched.body.purchasedTime).toBe('18:15')
    expect(patched.body.items).toHaveLength(1)
    expect(patched.body.items[0]).toMatchObject({
      name: 'Кофе',
      totalPriceMinor: 900,
      categoryId: 'restaurants',
    })
    expect(patched.body.fieldSources).toMatchObject({
      merchantName: 'USER',
      purchasedAt: 'USER',
      totalMinor: 'USER',
      items: 'USER',
    })
  })

  it('rejects invalid PATCH body with VALIDATION_FAILED', async () => {
    const { agent } = await registerAgent(app)
    const manual = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'MANUAL')
      .expect(202)

    const res = await agent
      .patch(`/api/v1/receipts/${manual.body.receiptId}`)
      .send({ merchantName: '', purchasedAt: '10.09.2026' })
      .expect(422)

    expect(res.body.code).toBe('VALIDATION_FAILED')
  })

  it('confirms receipt with ITEMS_SUM_MISMATCH warning when total differs from items sum', async () => {
    const { agent } = await registerAgent(app)
    const receiptId = await uploadAndProcess(agent, testImage)

    await agent.patch(`/api/v1/receipts/${receiptId}`).send({ totalMinor: 1000 }).expect(200)

    const confirmed = await agent.post(`/api/v1/receipts/${receiptId}/confirm`).expect(201)
    expect(confirmed.body).toEqual({
      status: 'CONFIRMED',
      warnings: [{ code: 'ITEMS_SUM_MISMATCH', differenceMinor: -430 }],
    })
  })

  it('rate limits reprocess using the user upload quota', async () => {
    const { agent, userId } = await registerAgent(app)
    const receiptId = await uploadAndProcess(agent, testImage)
    const redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1 })
    try {
      await redis.set(`upload:user:${userId}`, '30', 'EX', 3600)
    } finally {
      redis.disconnect()
    }

    const res = await agent.post(`/api/v1/receipts/${receiptId}/reprocess`).expect(429)
    expect(res.body.code).toBe('RATE_LIMIT_EXCEEDED')
  })

  it('rejects reprocess for manual receipt with NOT_FOUND', async () => {
    const { agent } = await registerAgent(app)
    const manual = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'MANUAL')
      .expect(202)

    const res = await agent.post(`/api/v1/receipts/${manual.body.receiptId}/reprocess`).expect(404)

    expect(res.body.code).toBe('NOT_FOUND')
  })

  it('confirms a manual receipt after patching required fields', async () => {
    const { agent } = await registerAgent(app)
    const manual = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .field('entryMode', 'MANUAL')
      .expect(202)
    const receiptId = manual.body.receiptId as string

    await agent
      .patch(`/api/v1/receipts/${receiptId}`)
      .send({
        merchantName: 'Кофейня',
        purchasedAt: '2026-09-12',
        totalMinor: 750,
        items: [
          {
            name: 'Латте',
            lineType: 'ITEM',
            quantity: '1',
            unit: 'PCS',
            unitPriceMinor: 750,
            totalPriceMinor: 750,
            categoryId: 'restaurants',
          },
        ],
      })
      .expect(200)

    const confirmed = await agent.post(`/api/v1/receipts/${receiptId}/confirm`).expect(201)
    expect(confirmed.body).toEqual({ status: 'CONFIRMED', warnings: [] })
  })
})
