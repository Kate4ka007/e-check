import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { INestApplication } from '@nestjs/common'
import { Queue, type Job } from 'bullmq'
import request from 'supertest'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { loadEnv } from '../config/env.schema'
import { JobStatus, ProcessingStatus } from '../generated/prisma'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'
import {
  FAIL_STUCK_PROCESSING_JOBS,
  MAINTENANCE_QUEUE,
  startStuckProcessingJobsWorker,
} from './stuck-processing-jobs'

describe('stuck processing jobs integration', () => {
  let app: INestApplication

  beforeAll(async () => {
    await ensureSystemCategories()
    app = await createTestApp()
  })

  afterEach(async () => {
    await resetTestData()
  })

  afterAll(async () => {
    await app.close()
    await disconnectTestPrisma()
  })

  async function registerAgent() {
    const agent = request.agent(app.getHttpServer())
    const res = await agent
      .post('/api/v1/auth/register')
      .send({
        email: `stuck-${randomUUID()}@example.com`,
        password: `Tst-${randomUUID().slice(0, 12)}!9Xk`,
        timezone: 'Europe/Minsk',
        baseCurrency: 'BYN',
      })
      .expect(201)
    return { agent, userId: res.body.id as string }
  }

  async function createJob(
    userId: string,
    status: JobStatus,
    minutesAgo: number,
    processingStatus: ProcessingStatus = ProcessingStatus.PROCESSING,
  ) {
    const prisma = getTestPrisma()
    const createdAt = new Date(Date.now() - minutesAgo * 60 * 1000)
    const receipt = await prisma.receipt.create({
      data: {
        userId,
        currency: 'BYN',
        entryMode: 'SCAN',
        processingStatus,
        jobs: {
          create: {
            requestId: randomUUID(),
            extractorKind: 'mock',
            status,
            attempt: 1,
            createdAt,
            startedAt: createdAt,
          },
        },
      },
      include: { jobs: true },
    })
    return { receiptId: receipt.id, jobId: receipt.jobs[0]!.id }
  }

  it('fails stuck jobs on schedule and lets the user restart recognition', async () => {
    const { agent, userId } = await registerAgent()
    const stuck = await createJob(userId, JobStatus.ACTIVE, 6)
    const fresh = await createJob(userId, JobStatus.ACTIVE, 4)
    const completed = await createJob(userId, JobStatus.COMPLETED, 20, ProcessingStatus.COMPLETED)
    const failed = await createJob(userId, JobStatus.FAILED, 20, ProcessingStatus.FAILED)
    const waiting = await createJob(userId, JobStatus.WAITING, 20, ProcessingStatus.PENDING)
    const retrying = await createJob(userId, JobStatus.RETRYING, 20, ProcessingStatus.PROCESSING)
    const prisma = getTestPrisma()
    const untouched = [fresh, completed, failed, waiting, retrying]

    async function snapshot() {
      return Promise.all(
        untouched.map(async ({ receiptId, jobId }) => ({
          receipt: await prisma.receipt.findUniqueOrThrow({ where: { id: receiptId } }),
          job: await prisma.processingJob.findUniqueOrThrow({ where: { id: jobId } }),
        })),
      )
    }
    const before = await snapshot()

    const redisUrl = loadEnv().REDIS_URL
    const controlQueue = new Queue(MAINTENANCE_QUEUE, { connection: { url: redisUrl } })
    await controlQueue.pause()
    await controlQueue.close()

    let delayedStuck!: Awaited<ReturnType<typeof createJob>>
    const scheduled = await startStuckProcessingJobsWorker(prisma, redisUrl)
    try {
      const schedulers = await scheduled.queue.getJobSchedulers()
      expect(schedulers).toHaveLength(1)
      expect(schedulers[0]).toMatchObject({
        key: FAIL_STUCK_PROCESSING_JOBS,
        name: FAIL_STUCK_PROCESSING_JOBS,
        every: 10 * 60 * 1000,
      })

      const initialDone = once(scheduled.worker, 'completed') as Promise<[Job]>
      await scheduled.queue.resume()
      const [initialJob] = await initialDone
      expect(initialJob.name).toBe(FAIL_STUCK_PROCESSING_JOBS)
      expect(
        (await prisma.processingJob.findUniqueOrThrow({ where: { id: stuck.jobId } })).status,
      ).toBe(JobStatus.FAILED)

      delayedStuck = await createJob(userId, JobStatus.ACTIVE, 6)

      const delayed = await scheduled.queue.getDelayed()
      expect(delayed).toHaveLength(1)
      const nextJob = delayed[0]!
      expect(nextJob.name).toBe(FAIL_STUCK_PROCESSING_JOBS)
      expect(nextJob.delay).toBeGreaterThan(9 * 60 * 1000)
      expect(nextJob.delay).toBeLessThanOrEqual(10 * 60 * 1000)

      const nextDone = once(scheduled.worker, 'completed') as Promise<[Job]>
      await nextJob.promote()
      const [completedJob] = await nextDone
      expect(completedJob.id).toBe(nextJob.id)
    } finally {
      await scheduled.close()
    }

    const stuckJob = await prisma.processingJob.findUniqueOrThrow({ where: { id: stuck.jobId } })
    expect(stuckJob).toMatchObject({
      status: JobStatus.FAILED,
      errorCode: 'PROCESSING_TIMEOUT',
      errorMessage: 'Receipt recognition timed out. Restart recognition to try again.',
    })
    expect(stuckJob.finishedAt).toBeInstanceOf(Date)
    expect(
      (await prisma.receipt.findUniqueOrThrow({ where: { id: stuck.receiptId } })).processingStatus,
    ).toBe(ProcessingStatus.FAILED)
    expect(
      await prisma.processingJob.findUniqueOrThrow({ where: { id: delayedStuck.jobId } }),
    ).toMatchObject({
      status: JobStatus.FAILED,
      errorCode: 'PROCESSING_TIMEOUT',
    })
    expect(
      (await prisma.processingJob.findUniqueOrThrow({ where: { id: fresh.jobId } })).status,
    ).toBe(JobStatus.ACTIVE)
    expect(await snapshot()).toEqual(before)

    const status = await agent.get(`/api/v1/receipts/${stuck.receiptId}/processing`).expect(200)
    expect(status.body).toMatchObject({
      processingStatus: 'FAILED',
      error: { code: 'PROCESSING_TIMEOUT', retryable: true },
    })

    await agent.post(`/api/v1/receipts/${stuck.receiptId}/reprocess`).expect(202)
    expect(
      (await prisma.receipt.findUniqueOrThrow({ where: { id: stuck.receiptId } })).processingStatus,
    ).toBe(ProcessingStatus.PENDING)
  })
})
