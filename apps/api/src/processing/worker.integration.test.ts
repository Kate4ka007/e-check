import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import type { ParsedReceipt } from '@receipt-tracker/contracts'
import { Queue, Worker } from 'bullmq'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import { loadEnv } from '../config/env.schema'
import { JobStatus, ProcessingStatus } from '../generated/prisma'
import type { ExtractionResult, ReceiptExtractor } from '../extraction/receipt-extractor'
import {
  RECEIPT_PROCESSING_QUEUE,
  type ReceiptProcessingJobData,
} from '../receipts/receipt-queue.service'
import { StorageService } from '../storage/storage.service'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'
import { ExtractionCache } from './extraction-cache'
import { createProcessingOrchestrator } from './processing.orchestrator'

import { failStuckProcessingJobs } from './stuck-processing-jobs'

const prompt = vi.hoisted(() => ({ version: 'v2' }))
vi.mock('../extraction/prompts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../extraction/prompts')>()
  return {
    ...actual,
    get PROMPT_VERSION() {
      return prompt.version
    },
  }
})

function uniquePassword(): string {
  return `Tst-${randomUUID().slice(0, 12)}!9Xk`
}

async function registerAgent(app: INestApplication, baseCurrency = 'BYN') {
  const agent = request.agent(app.getHttpServer())
  const res = await agent
    .post('/api/v1/auth/register')
    .send({
      email: `worker-${randomUUID()}@example.com`,
      password: uniquePassword(),
      timezone: 'Europe/Minsk',
      baseCurrency,
    })
    .expect(201)
  return { agent, userId: res.body.id as string }
}

function sampleParsed(overrides: Partial<ParsedReceipt> = {}): ParsedReceipt {
  return {
    merchantName: 'Евроопт',
    purchasedAt: '2026-09-02',
    purchasedTime: '19:30',
    currency: 'BYN',
    items: [
      {
        name: 'Яблоки',
        lineType: 'ITEM',
        quantity: '1.5',
        unit: 'KG',
        unitPrice: '4.00',
        totalPrice: '6.00',
        categorySlug: 'groceries',
      },
    ],
    subtotal: '6.00',
    taxTotal: null,
    discountTotal: null,
    total: '6.00',
    ...overrides,
  }
}

function makeExtractor(result: ExtractionResult | (() => Promise<ExtractionResult>)) {
  const extract = vi.fn(async () => (typeof result === 'function' ? result() : result))
  const extractor: ReceiptExtractor = { kind: 'vision', extract }
  return { extractor, extract }
}

let testImage: Buffer

describe('worker and processing orchestrator integration', () => {
  let app: INestApplication
  const caches: ExtractionCache[] = []

  beforeAll(async () => {
    testImage = await sharp({
      create: {
        width: 480,
        height: 640,
        channels: 3,
        background: { r: 230, g: 230, b: 230 },
      },
    })
      .jpeg()
      .toBuffer()

    await ensureSystemCategories()
    app = await createTestApp()
  })

  afterEach(async () => {
    for (const cache of caches.splice(0)) cache.close()
    prompt.version = 'v2'
    await resetTestData()
    await ensureSystemCategories()
  })

  afterAll(async () => {
    await app.close()
    await disconnectTestPrisma()
  })

  async function uploadReceipt(agent: ReturnType<typeof request.agent>) {
    const upload = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .attach('file', testImage, 'receipt.jpg')
      .expect(202)
    const receiptId = upload.body.receiptId as string
    const prisma = getTestPrisma()
    const receipt = await prisma.receipt.findUniqueOrThrow({ where: { id: receiptId } })
    const job = await prisma.processingJob.findFirstOrThrow({
      where: { receiptId },
      orderBy: { createdAt: 'desc' },
    })
    return { receiptId, userId: receipt.userId, requestId: job.requestId, jobId: job.id }
  }

  function buildOrchestrator(extractor: ReceiptExtractor, models = loadEnv().EXTRACTOR_MODELS) {
    const env = { ...loadEnv(), EXTRACTOR_MODELS: models }
    const storage = new StorageService(env)
    const cache = new ExtractionCache(env)
    caches.push(cache)
    return {
      storage,
      orchestrator: createProcessingOrchestrator({
        prisma: getTestPrisma(),
        storage,
        extractor,
        env,
        cache,
      }),
    }
  }

  it('processes an uploaded job through a real BullMQ worker and stores raw result in S3', async () => {
    const { agent } = await registerAgent(app)
    const { receiptId, jobId } = await uploadReceipt(agent)

    const { extractor } = makeExtractor({
      ok: true,
      data: sampleParsed(),
      raw: { source: 'mock-vision' },
      model: 'test-vision',
      durationMs: 42,
      costMicros: 150,
      attempts: 1,
    })
    const { orchestrator, storage } = buildOrchestrator(extractor)

    const env = loadEnv()
    let resolveDone!: () => void
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })

    const worker = new Worker<ReceiptProcessingJobData>(
      RECEIPT_PROCESSING_QUEUE,
      async (job) => {
        await orchestrator.process(job.data)
      },
      { connection: { url: env.REDIS_URL }, concurrency: 1 },
    )
    worker.on('completed', () => resolveDone())

    try {
      await done
    } finally {
      await worker.close()
    }

    const prisma = getTestPrisma()
    const receipt = await prisma.receipt.findUniqueOrThrow({
      where: { id: receiptId },
      include: { items: true, merchant: true },
    })
    expect(receipt.processingStatus).toBe('COMPLETED')
    expect(receipt.totalMinor).toBe(600)
    expect(receipt.merchant?.name).toBe('Евроопт')
    expect(receipt.items).toHaveLength(1)

    const job = await prisma.processingJob.findUniqueOrThrow({ where: { id: jobId } })
    expect(job).toMatchObject({
      status: 'COMPLETED',
      providerModel: 'test-vision',
      durationMs: 42,
      costMicros: 150,
    })
    expect(job.rawResultKey).toBeTruthy()
    const rawBuffer = await storage.getObject(job.rawResultKey!)
    expect(JSON.parse(rawBuffer.toString('utf8'))).toEqual({ source: 'mock-vision' })
  })

  it('passes baseCurrency and knownMerchants hints to the extractor', async () => {
    const { agent, userId } = await registerAgent(app, 'EUR')
    await getTestPrisma().merchant.create({
      data: { userId, name: 'Lidl', normalizedName: 'lidl' },
    })

    const data = await uploadReceipt(agent)
    const { extractor, extract } = makeExtractor({
      ok: true,
      data: sampleParsed({ currency: 'EUR' }),
      raw: {},
      model: 'test-vision',
      durationMs: 10,
      costMicros: 0,
      attempts: 1,
    })

    await buildOrchestrator(extractor).orchestrator.process(data)

    const callArg = (extract.mock.calls[0] as unknown as [{ hints: unknown }])[0]
    expect(callArg.hints).toEqual({
      expectedCurrency: 'EUR',
      knownMerchants: ['Lidl'],
    })
  })

  it('skips processing when receipt is already completed, skipped or deleted', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    const { extractor, extract } = makeExtractor({
      ok: true,
      data: sampleParsed(),
      raw: {},
      model: 'm',
      durationMs: 1,
      costMicros: 0,
      attempts: 1,
    })
    const { orchestrator } = buildOrchestrator(extractor)

    await getTestPrisma().receipt.update({
      where: { id: data.receiptId },
      data: { processingStatus: 'COMPLETED' },
    })
    await orchestrator.process(data)

    await getTestPrisma().receipt.update({
      where: { id: data.receiptId },
      data: { processingStatus: 'SKIPPED' },
    })
    await orchestrator.process(data)

    await getTestPrisma().receipt.update({
      where: { id: data.receiptId },
      data: { processingStatus: 'PENDING', deletedAt: new Date() },
    })
    await orchestrator.process(data)

    expect(extract).not.toHaveBeenCalled()
  })

  it('fails permanently without retry on EXTRACTION_INVALID_RESPONSE', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    const { extractor } = makeExtractor({
      ok: false,
      data: null,
      raw: { broken: true },
      model: 'bad-model',
      durationMs: 25,
      costMicros: 10,
      attempts: 1,
      errorCode: 'EXTRACTION_INVALID_RESPONSE',
      errorMessage: 'items: expected array',
    })

    await expect(buildOrchestrator(extractor).orchestrator.process(data)).resolves.toBeUndefined()

    const status = await agent.get(`/api/v1/receipts/${data.receiptId}/processing`).expect(200)
    expect(status.body).toMatchObject({
      processingStatus: 'FAILED',
      stage: null,
      error: {
        code: 'EXTRACTION_INVALID_RESPONSE',
        retryable: true,
      },
    })

    const job = await getTestPrisma().processingJob.findUniqueOrThrow({ where: { id: data.jobId } })
    expect(job.status).toBe('FAILED')
    expect(job.attempt).toBe(1)
  })

  it('retries transient EXTRACTION_FAILED until maxAttempts and then fails permanently', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    await getTestPrisma().processingJob.update({
      where: { id: data.jobId },
      data: { maxAttempts: 2 },
    })

    const { extractor } = makeExtractor({
      ok: false,
      data: null,
      raw: null,
      model: 'flaky-model',
      durationMs: 15,
      costMicros: 0,
      attempts: 1,
      errorCode: 'EXTRACTION_FAILED',
      errorMessage: 'upstream 503',
    })
    const { orchestrator } = buildOrchestrator(extractor)

    await expect(orchestrator.process(data)).rejects.toThrow('upstream 503')
    const afterFirst = await getTestPrisma().processingJob.findUniqueOrThrow({
      where: { id: data.jobId },
    })
    expect(afterFirst.status).toBe('RETRYING')
    expect(afterFirst.attempt).toBe(1)

    await expect(orchestrator.process(data)).resolves.toBeUndefined()
    const afterSecond = await getTestPrisma().processingJob.findUniqueOrThrow({
      where: { id: data.jobId },
    })
    expect(afterSecond.status).toBe('FAILED')
    expect(afterSecond.attempt).toBe(2)

    const status = await agent.get(`/api/v1/receipts/${data.receiptId}/processing`).expect(200)
    expect(status.body).toMatchObject({
      processingStatus: 'FAILED',
      error: { code: 'EXTRACTION_FAILED', retryable: false },
    })
  })

  it('catches unexpected extractor exceptions and triggers retryable failure', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    const extractor: ReceiptExtractor = {
      kind: 'vision',
      extract: vi.fn(async () => {
        throw new Error('socket hang up')
      }),
    }

    await expect(buildOrchestrator(extractor).orchestrator.process(data)).rejects.toThrow(
      'socket hang up',
    )

    const job = await getTestPrisma().processingJob.findUniqueOrThrow({ where: { id: data.jobId } })
    expect(job.status).toBe('RETRYING')
    expect(job.errorCode).toBe('EXTRACTION_FAILED')
    expect(job.errorMessage).toBe('socket hang up')
  })

  it('retries via BullMQ worker and succeeds on second attempt', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)

    let calls = 0
    const { extractor } = makeExtractor(async () => {
      calls += 1
      if (calls === 1) {
        return {
          ok: false,
          data: null,
          raw: null,
          model: 'flaky',
          durationMs: 5,
          costMicros: 0,
          attempts: 1,
          errorCode: 'EXTRACTION_FAILED',
          errorMessage: 'temporary error',
        }
      }
      return {
        ok: true,
        data: sampleParsed({ total: '9.50' }),
        raw: { ok: true },
        model: 'flaky',
        durationMs: 10,
        costMicros: 0,
        attempts: 1,
      }
    })

    const env = loadEnv()
    const { orchestrator } = buildOrchestrator(extractor)
    const retryQueueName = `receipt-retry-test-${randomUUID()}`
    const queue = new Queue<ReceiptProcessingJobData>(retryQueueName, {
      connection: { url: env.REDIS_URL },
    })

    let resolveDone!: () => void
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })

    const worker = new Worker<ReceiptProcessingJobData>(
      retryQueueName,
      async (job) => {
        await orchestrator.process(job.data)
      },
      { connection: { url: env.REDIS_URL }, concurrency: 1 },
    )
    worker.on('completed', () => resolveDone())

    try {
      await queue.add('process', data, {
        attempts: 3,
        backoff: { type: 'fixed', delay: 50 },
      })
      await done
    } finally {
      await worker.close()
      await queue.obliterate({ force: true })
      await queue.close()
    }

    expect(calls).toBe(2)
    const receipt = await getTestPrisma().receipt.findUniqueOrThrow({
      where: { id: data.receiptId },
    })
    expect(receipt.processingStatus).toBe('COMPLETED')
    expect(receipt.totalMinor).toBe(950)
  })

  it('preserves USER-edited fields and items on reprocess while updating AI fields', async () => {
    const { agent } = await registerAgent(app)
    const first = await uploadReceipt(agent)

    const { extractor: firstExtractor } = makeExtractor({
      ok: true,
      data: sampleParsed({ merchantName: 'Initial Shop', total: '6.00', purchasedTime: '10:00' }),
      raw: {},
      model: 'm1',
      durationMs: 10,
      costMicros: 0,
      attempts: 1,
    })
    await buildOrchestrator(firstExtractor).orchestrator.process(first)

    await agent
      .patch(`/api/v1/receipts/${first.receiptId}`)
      .send({
        merchantName: 'Моё название',
        totalMinor: 777,
        items: [
          {
            name: 'Ручная позиция',
            lineType: 'ITEM',
            quantity: '1',
            unit: 'PCS',
            unitPriceMinor: 777,
            totalPriceMinor: 777,
            categoryId: 'other',
          },
        ],
      })
      .expect(200)

    await agent.post(`/api/v1/receipts/${first.receiptId}/reprocess`).expect(202)
    const latestJob = await getTestPrisma().processingJob.findFirstOrThrow({
      where: { receiptId: first.receiptId },
      orderBy: { createdAt: 'desc' },
    })

    const { extractor: secondExtractor } = makeExtractor({
      ok: true,
      data: sampleParsed({
        merchantName: 'New AI Shop',
        total: '9.99',
        purchasedTime: '22:15',
      }),
      raw: {},
      model: 'm2',
      durationMs: 10,
      costMicros: 0,
      attempts: 1,
    })
    await buildOrchestrator(secondExtractor, 'm2').orchestrator.process({
      receiptId: first.receiptId,
      userId: first.userId,
      requestId: latestJob.requestId,
    })

    const detail = await agent.get(`/api/v1/receipts/${first.receiptId}`).expect(200)
    expect(detail.body.merchant.name).toBe('Моё название')
    expect(detail.body.totalMinor).toBe(777)
    expect(detail.body.purchasedTime).toBe('22:15')
    expect(detail.body.items).toHaveLength(1)
    expect(detail.body.items[0].name).toBe('Ручная позиция')
  })

  it('overwrites AI fields and replaces items on reprocess when user did not edit them', async () => {
    const { agent } = await registerAgent(app)
    const first = await uploadReceipt(agent)

    const { extractor: firstExtractor } = makeExtractor({
      ok: true,
      data: sampleParsed({ merchantName: 'Old Shop', total: '6.00' }),
      raw: {},
      model: 'm1',
      durationMs: 10,
      costMicros: 0,
      attempts: 1,
    })
    await buildOrchestrator(firstExtractor).orchestrator.process(first)

    await agent.post(`/api/v1/receipts/${first.receiptId}/reprocess`).expect(202)
    const latestJob = await getTestPrisma().processingJob.findFirstOrThrow({
      where: { receiptId: first.receiptId },
      orderBy: { createdAt: 'desc' },
    })

    const { extractor: secondExtractor } = makeExtractor({
      ok: true,
      data: sampleParsed({
        merchantName: 'Updated Shop',
        total: '12.50',
        items: [
          {
            name: 'Сыр',
            lineType: 'ITEM',
            quantity: '1',
            unit: 'PCS',
            unitPrice: '12.50',
            totalPrice: '12.50',
            categorySlug: 'groceries',
          },
        ],
      }),
      raw: {},
      model: 'm2',
      durationMs: 10,
      costMicros: 0,
      attempts: 1,
    })
    await buildOrchestrator(secondExtractor, 'm2').orchestrator.process({
      receiptId: first.receiptId,
      userId: first.userId,
      requestId: latestJob.requestId,
    })

    const detail = await agent.get(`/api/v1/receipts/${first.receiptId}`).expect(200)
    expect(detail.body.merchant.name).toBe('Updated Shop')
    expect(detail.body.totalMinor).toBe(1250)
    expect(detail.body.items).toHaveLength(1)
    expect(detail.body.items[0].name).toBe('Сыр')
  })

  it('fails permanently with RECEIPT_IMAGE_INVALID when receipt has no imageKey', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    await getTestPrisma().receipt.update({
      where: { id: data.receiptId },
      data: { imageKey: null },
    })

    const { extractor, extract } = makeExtractor({
      ok: true,
      data: sampleParsed(),
      raw: {},
      model: 'm',
      durationMs: 1,
      costMicros: 0,
      attempts: 1,
    })
    await buildOrchestrator(extractor).orchestrator.process(data)

    expect(extract).not.toHaveBeenCalled()
    const job = await getTestPrisma().processingJob.findUniqueOrThrow({ where: { id: data.jobId } })
    expect(job.status).toBe('FAILED')
    expect(job.errorCode).toBe('RECEIPT_IMAGE_INVALID')
  })

  it('reuses existing merchant by normalized name across processed receipts', async () => {
    const { agent } = await registerAgent(app)
    const first = await uploadReceipt(agent)
    const secondImage = await sharp({
      create: {
        width: 480,
        height: 640,
        channels: 3,
        background: { r: 210, g: 220, b: 230 },
      },
    })
      .jpeg()
      .toBuffer()

    const upload2 = await agent
      .post('/api/v1/receipts/upload')
      .set('Idempotency-Key', randomUUID())
      .attach('file', secondImage, 'receipt2.jpg')
      .expect(202)
    const receipt2Id = upload2.body.receiptId as string
    const job2 = await getTestPrisma().processingJob.findFirstOrThrow({
      where: { receiptId: receipt2Id },
    })

    const { extractor: ex1 } = makeExtractor({
      ok: true,
      data: sampleParsed({ merchantName: '  Евроопт  Маркет ' }),
      raw: {},
      model: 'm',
      durationMs: 5,
      costMicros: 0,
      attempts: 1,
    })
    const { extractor: ex2 } = makeExtractor({
      ok: true,
      data: sampleParsed({ merchantName: 'евроопт маркет' }),
      raw: {},
      model: 'm',
      durationMs: 5,
      costMicros: 0,
      attempts: 1,
    })

    await buildOrchestrator(ex1).orchestrator.process(first)
    await buildOrchestrator(ex2).orchestrator.process({
      receiptId: receipt2Id,
      userId: first.userId,
      requestId: job2.requestId,
    })

    const merchants = await getTestPrisma().merchant.findMany({ where: { userId: first.userId } })
    expect(merchants).toHaveLength(1)
  })

  type LateOutcome = 'success' | 'failure' | 'exception'

  function delayedExtraction(outcome: LateOutcome) {
    let markStarted!: () => void
    let release!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const { extractor } = makeExtractor(async (): Promise<ExtractionResult> => {
      markStarted()
      await released
      if (outcome === 'exception') throw new Error('late socket error')
      if (outcome === 'failure') {
        return {
          ok: false,
          data: null,
          raw: null,
          model: 'late-vision',
          durationMs: 10,
          costMicros: 0,
          attempts: 1,
          errorCode: 'EXTRACTION_FAILED',
          errorMessage: 'late extraction error',
        }
      }
      return {
        ok: true,
        data: sampleParsed({ total: '9.99' }),
        raw: { source: 'late' },
        model: 'late-vision',
        durationMs: 10,
        costMicros: 0,
        attempts: 1,
      }
    })
    return { orchestrator: buildOrchestrator(extractor).orchestrator, started, release }
  }

  async function timeoutJob(jobId: string) {
    const prisma = getTestPrisma()
    await prisma.processingJob.update({
      where: { id: jobId },
      data: { createdAt: new Date(Date.now() - 6 * 60 * 1000) },
    })
    await failStuckProcessingJobs(prisma)
  }

  function processingSnapshot(receiptId: string) {
    return getTestPrisma().receipt.findUniqueOrThrow({
      where: { id: receiptId },
      include: {
        items: { orderBy: { position: 'asc' } },
        jobs: { orderBy: { createdAt: 'asc' } },
      },
    })
  }

  it.each<LateOutcome>(['success', 'failure', 'exception'])(
    'discards late %s of a timed-out job and completes the BullMQ job without retry',
    async (outcome) => {
      const { agent } = await registerAgent(app)
      const data = await uploadReceipt(agent)
      const delayed = delayedExtraction(outcome)
      const env = loadEnv()
      const queueName = `receipt-timeout-test-${randomUUID()}`
      const queue = new Queue<ReceiptProcessingJobData>(queueName, {
        connection: { url: env.REDIS_URL },
      })
      let resolveDone!: () => void
      const done = new Promise<void>((resolve) => {
        resolveDone = resolve
      })
      const worker = new Worker<ReceiptProcessingJobData>(
        queueName,
        async (job) => {
          await delayed.orchestrator.process(job.data)
        },
        { connection: { url: env.REDIS_URL }, concurrency: 1 },
      )
      worker.on('completed', () => resolveDone())
      worker.on('failed', () => resolveDone())

      try {
        const queued = await queue.add('process', data, {
          attempts: 3,
          backoff: { type: 'fixed', delay: 50 },
        })
        await delayed.started
        await timeoutJob(data.jobId)
        const before = await processingSnapshot(data.receiptId)
        expect(before.processingStatus).toBe('FAILED')
        expect(before.jobs[0]).toMatchObject({
          status: 'FAILED',
          errorCode: 'PROCESSING_TIMEOUT',
        })

        delayed.release()
        await done

        expect(await processingSnapshot(data.receiptId)).toEqual(before)
        const finished = await queue.getJob(queued.id!)
        expect(await finished!.getState()).toBe('completed')
        expect(finished!.attemptsMade).toBe(1)
      } finally {
        delayed.release()
        await worker.close()
        await queue.obliterate({ force: true })
        await queue.close()
      }
    },
  )

  it.each<{ outcome: LateOutcome; stage: 'pending' | 'active' | 'completed' }>([
    { outcome: 'success', stage: 'pending' },
    { outcome: 'failure', stage: 'active' },
    { outcome: 'exception', stage: 'active' },
    { outcome: 'success', stage: 'completed' },
    { outcome: 'failure', stage: 'completed' },
    { outcome: 'exception', stage: 'completed' },
  ])(
    'does not overwrite restarted recognition with old late $outcome when new job is $stage',
    async ({ outcome, stage }) => {
      const { agent } = await registerAgent(app)
      const data = await uploadReceipt(agent)
      const prisma = getTestPrisma()
      const old = delayedExtraction(outcome)
      const oldProcessing = old.orchestrator.process(data)
      await old.started
      await timeoutJob(data.jobId)

      await agent.post(`/api/v1/receipts/${data.receiptId}/reprocess`).expect(202)
      const newJob = await prisma.processingJob.findFirstOrThrow({
        where: { receiptId: data.receiptId, id: { not: data.jobId } },
      })
      const newData = {
        receiptId: data.receiptId,
        userId: data.userId,
        requestId: newJob.requestId,
      }
      const next = delayedExtraction('success')
      let newProcessing: Promise<void> | undefined
      try {
        if (stage !== 'pending') {
          newProcessing = next.orchestrator.process(newData)
          await next.started
        }
        if (stage === 'completed') {
          next.release()
          await newProcessing
        }

        const before = await processingSnapshot(data.receiptId)
        old.release()
        await expect(oldProcessing).resolves.toBeUndefined()
        expect(await processingSnapshot(data.receiptId)).toEqual(before)

        if (stage === 'pending') {
          newProcessing = next.orchestrator.process(newData)
        }
        next.release()
        await newProcessing

        const after = await processingSnapshot(data.receiptId)
        expect(after.processingStatus).toBe('COMPLETED')
        expect(after.totalMinor).toBe(999)
        expect(after.items).toHaveLength(1)
        expect(after.jobs.find((job) => job.id === data.jobId)).toMatchObject({
          status: 'FAILED',
          errorCode: 'PROCESSING_TIMEOUT',
        })
        expect(after.jobs.find((job) => job.id === newJob.id)).toMatchObject({
          status: 'COMPLETED',
          providerModel: 'late-vision',
          errorCode: null,
        })
      } finally {
        old.release()
        next.release()
        await oldProcessing
        await newProcessing
      }
    },
  )

  function successfulExtraction(): ExtractionResult {
    return {
      ok: true,
      data: sampleParsed(),
      raw: { source: 'mock-vision' },
      model: 'test-vision',
      durationMs: 10,
      costMicros: 0,
      attempts: 1,
    }
  }

  it.each([JobStatus.FAILED, JobStatus.COMPLETED])(
    'ignores redelivery of a %s processing job and changes nothing',
    async (status) => {
      const { agent } = await registerAgent(app)
      const data = await uploadReceipt(agent)
      if (status === JobStatus.COMPLETED) {
        await buildOrchestrator(
          makeExtractor(successfulExtraction()).extractor,
        ).orchestrator.process(data)
        await agent.post(`/api/v1/receipts/${data.receiptId}/reprocess`).expect(202)
      } else {
        const delayed = delayedExtraction('success')
        const processing = delayed.orchestrator.process(data)
        try {
          await delayed.started
          await timeoutJob(data.jobId)
        } finally {
          delayed.release()
          await processing
        }
      }

      const before = await processingSnapshot(data.receiptId)
      expect(before.jobs.find((job) => job.id === data.jobId)).toMatchObject({
        status,
        attempt: 1,
      })

      const redelivered = makeExtractor(successfulExtraction())
      await expect(
        buildOrchestrator(redelivered.extractor).orchestrator.process(data),
      ).resolves.toBeUndefined()

      expect(redelivered.extract).not.toHaveBeenCalled()
      expect(await processingSnapshot(data.receiptId)).toEqual(before)
    },
  )

  it.each<{ oldStatus: JobStatus; stage: 'pending' | 'active' }>([
    { oldStatus: JobStatus.FAILED, stage: 'pending' },
    { oldStatus: JobStatus.FAILED, stage: 'active' },
    { oldStatus: JobStatus.WAITING, stage: 'pending' },
    { oldStatus: JobStatus.RETRYING, stage: 'pending' },
    { oldStatus: JobStatus.ACTIVE, stage: 'active' },
  ])(
    'ignores old $oldStatus job after restart when new job is $stage',
    async ({ oldStatus, stage }) => {
      const { agent } = await registerAgent(app)
      const data = await uploadReceipt(agent)
      const prisma = getTestPrisma()
      const old = delayedExtraction('success')
      const oldProcessing = old.orchestrator.process(data)
      try {
        await old.started
        await timeoutJob(data.jobId)
      } finally {
        old.release()
        await oldProcessing
      }

      await agent.post(`/api/v1/receipts/${data.receiptId}/reprocess`).expect(202)
      const newJob = await prisma.processingJob.findFirstOrThrow({
        where: { receiptId: data.receiptId, id: { not: data.jobId } },
      })
      await prisma.processingJob.update({
        where: { id: data.jobId },
        data: { status: oldStatus },
      })
      const newData = {
        receiptId: data.receiptId,
        userId: data.userId,
        requestId: newJob.requestId,
      }

      const next = delayedExtraction('success')
      let newProcessing: Promise<void> | undefined
      try {
        if (stage === 'active') {
          newProcessing = next.orchestrator.process(newData)
          await next.started
        }

        const before = await processingSnapshot(data.receiptId)
        const redelivered = makeExtractor(successfulExtraction())
        await expect(
          buildOrchestrator(redelivered.extractor).orchestrator.process(data),
        ).resolves.toBeUndefined()
        expect(redelivered.extract).not.toHaveBeenCalled()
        expect(await processingSnapshot(data.receiptId)).toEqual(before)

        if (stage === 'pending') {
          newProcessing = next.orchestrator.process(newData)
        }
        next.release()
        await newProcessing

        const after = await processingSnapshot(data.receiptId)
        expect(after.processingStatus).toBe(ProcessingStatus.COMPLETED)
        expect(after.jobs.find((job) => job.id === data.jobId)?.status).toBe(oldStatus)
        expect(after.jobs.find((job) => job.id === newJob.id)).toMatchObject({
          status: JobStatus.COMPLETED,
          attempt: 1,
        })
      } finally {
        next.release()
        await newProcessing
      }
    },
  )

  it.each([JobStatus.WAITING, JobStatus.RETRYING, JobStatus.ACTIVE])(
    'starts and completes a %s processing job',
    async (status) => {
      const { agent } = await registerAgent(app)
      const data = await uploadReceipt(agent)
      const prisma = getTestPrisma()

      if (status === JobStatus.RETRYING) {
        const retry = makeExtractor({
          ok: false,
          data: null,
          raw: null,
          model: 'test-vision',
          durationMs: 10,
          costMicros: 0,
          attempts: 1,
          errorCode: 'EXTRACTION_FAILED',
          errorMessage: 'temporary error',
        })
        await expect(buildOrchestrator(retry.extractor).orchestrator.process(data)).rejects.toThrow(
          'temporary error',
        )
      } else if (status === JobStatus.ACTIVE) {
        await prisma.processingJob.update({
          where: { id: data.jobId },
          data: { status: JobStatus.ACTIVE, attempt: 1, startedAt: new Date() },
        })
        await prisma.receipt.update({
          where: { id: data.receiptId },
          data: { processingStatus: ProcessingStatus.PROCESSING },
        })
      }

      const initialAttempt = status === JobStatus.WAITING ? 0 : 1
      let during: Awaited<ReturnType<typeof processingSnapshot>> | undefined
      const { extractor } = makeExtractor(async () => {
        during = await processingSnapshot(data.receiptId)
        return successfulExtraction()
      })
      await buildOrchestrator(extractor).orchestrator.process(data)

      expect(during?.processingStatus).toBe(ProcessingStatus.PROCESSING)
      expect(during?.jobs[0]).toMatchObject({
        status: JobStatus.ACTIVE,
        attempt: initialAttempt + 1,
        startedAt: expect.any(Date),
      })
      const after = await processingSnapshot(data.receiptId)
      expect(after.processingStatus).toBe(ProcessingStatus.COMPLETED)
      expect(after.jobs[0]).toMatchObject({
        status: JobStatus.COMPLETED,
        attempt: initialAttempt + 1,
      })
    },
  )
  async function nextProcessing(
    agent: ReturnType<typeof request.agent>,
    data: {
      receiptId: string
      userId: string
    },
  ): Promise<ReceiptProcessingJobData> {
    await agent.post(`/api/v1/receipts/${data.receiptId}/reprocess`).expect(202)
    const job = await getTestPrisma().processingJob.findFirstOrThrow({
      where: { receiptId: data.receiptId },
      orderBy: { createdAt: 'desc' },
    })
    return { receiptId: data.receiptId, userId: data.userId, requestId: job.requestId }
  }

  it('reuses a successful extraction when reprocessing the same file', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    const { extractor, extract } = makeExtractor({ ...successfulExtraction(), costMicros: 100 })
    const orchestrator = buildOrchestrator(extractor).orchestrator

    await orchestrator.process(data)
    const next = await nextProcessing(agent, data)
    await orchestrator.process(next)

    expect(extract).toHaveBeenCalledTimes(1)
    const receipt = await getTestPrisma().receipt.findUniqueOrThrow({
      where: { id: data.receiptId },
      include: { items: true },
    })
    expect(receipt.processingStatus).toBe('COMPLETED')
    expect(receipt.totalMinor).toBe(600)
    expect(receipt.items).toHaveLength(1)
    const job = await getTestPrisma().processingJob.findFirstOrThrow({
      where: { receiptId: data.receiptId, requestId: next.requestId },
    })
    expect(job).toMatchObject({ status: 'COMPLETED', providerModel: 'test-vision', costMicros: 0 })
  })

  it('extracts again when the prompt version, model, or extractor kind changes', async () => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    const { extractor, extract } = makeExtractor(successfulExtraction())

    await buildOrchestrator(extractor, 'model-a').orchestrator.process(data)
    await buildOrchestrator(extractor, 'model-a').orchestrator.process(
      await nextProcessing(agent, data),
    )
    expect(extract).toHaveBeenCalledTimes(1)

    await buildOrchestrator(extractor, 'model-b').orchestrator.process(
      await nextProcessing(agent, data),
    )
    expect(extract).toHaveBeenCalledTimes(2)

    prompt.version = 'v3'
    await buildOrchestrator(extractor, 'model-b').orchestrator.process(
      await nextProcessing(agent, data),
    )
    expect(extract).toHaveBeenCalledTimes(3)

    await buildOrchestrator({ kind: 'ocr-service', extract }, 'model-b').orchestrator.process(
      await nextProcessing(agent, data),
    )
    expect(extract).toHaveBeenCalledTimes(4)
  })

  it('does not share cached extraction results between users with the same file', async () => {
    const first = await registerAgent(app)
    const second = await registerAgent(app)
    const firstData = await uploadReceipt(first.agent)
    const secondData = await uploadReceipt(second.agent)
    const firstExtractor = makeExtractor({
      ...successfulExtraction(),
      data: sampleParsed({ merchantName: 'First User Shop' }),
    })
    const secondExtractor = makeExtractor({
      ...successfulExtraction(),
      data: sampleParsed({ merchantName: 'Second User Shop' }),
    })

    await buildOrchestrator(firstExtractor.extractor).orchestrator.process(firstData)
    await buildOrchestrator(secondExtractor.extractor).orchestrator.process(secondData)

    expect(firstExtractor.extract).toHaveBeenCalledTimes(1)
    expect(secondExtractor.extract).toHaveBeenCalledTimes(1)
    const firstDetail = await first.agent.get(`/api/v1/receipts/${firstData.receiptId}`).expect(200)
    const secondDetail = await second.agent
      .get(`/api/v1/receipts/${secondData.receiptId}`)
      .expect(200)
    expect(firstDetail.body.merchant.name).toBe('First User Shop')
    expect(secondDetail.body.merchant.name).toBe('Second User Shop')
  })

  it.each(['failure', 'exception'])('does not cache extraction %s', async (outcome) => {
    const { agent } = await registerAgent(app)
    const data = await uploadReceipt(agent)
    const failed = makeExtractor(async (): Promise<ExtractionResult> => {
      if (outcome === 'exception') throw new Error('provider unavailable')
      return {
        ok: false,
        data: null,
        raw: null,
        model: 'test-vision',
        durationMs: 10,
        costMicros: 0,
        attempts: 1,
        errorCode: 'EXTRACTION_INVALID_RESPONSE',
        errorMessage: 'Invalid response',
      }
    })
    await buildOrchestrator(failed.extractor)
      .orchestrator.process(data)
      .catch(() => undefined)

    const success = makeExtractor(successfulExtraction())
    await buildOrchestrator(success.extractor).orchestrator.process(
      outcome === 'exception' ? data : await nextProcessing(agent, data),
    )

    expect(success.extract).toHaveBeenCalledTimes(1)
    const receipt = await getTestPrisma().receipt.findUniqueOrThrow({
      where: { id: data.receiptId },
    })
    expect(receipt.processingStatus).toBe('COMPLETED')
  })
})
