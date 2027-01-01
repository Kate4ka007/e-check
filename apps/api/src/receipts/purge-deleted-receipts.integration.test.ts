import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { Queue, type Job } from 'bullmq'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadEnv } from '../config/env.schema'
import { EntryMode, type Prisma } from '../generated/prisma'
import {
  FAIL_STUCK_PROCESSING_JOBS,
  startStuckProcessingJobsWorker,
} from '../processing/stuck-processing-jobs'
import { StorageService } from '../storage/storage.service'
import { disconnectTestPrisma, getTestPrisma, resetTestData } from '../test/test-db'
import {
  PURGE_DELETED_RECEIPTS,
  purgeDeletedReceipts,
  startPurgeDeletedReceiptsWorker,
} from './purge-deleted-receipts'

const DAY_MS = 24 * 60 * 60 * 1000
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS)

describe('purge deleted receipts integration', () => {
  let storage: StorageService
  let users: string[]
  const prisma = getTestPrisma()

  beforeAll(async () => {
    storage = new StorageService(loadEnv())
    await storage.ensureBucket()
  })

  beforeEach(async () => {
    await resetTestData()
    users = [randomUUID(), randomUUID()]
    await prisma.user.createMany({
      data: users.map((id) => ({ id, email: id + '@example.com', passwordHash: 'test' })),
    })
  })

  afterAll(async () => {
    await resetTestData()
    vi.restoreAllMocks()
    storage.onModuleDestroy()
    await disconnectTestPrisma()
  })

  async function seed(
    deletedDays: number | null,
    user = 0,
    data: Partial<Prisma.ReceiptUncheckedCreateInput> = {},
  ) {
    const userId = users[user]!
    const id = data.id ?? randomUUID()
    const imageKey = storage.receiptImageKey(userId, id)
    const thumbnailKey = storage.receiptThumbnailKey(userId, id)
    const jobs = [0, 1, 2].map((i) => ({
      requestId: randomUUID(),
      extractorKind: 'mock',
      rawResultKey: i < 2 ? storage.rawResultKey(userId, id, randomUUID()) : null,
    }))
    const keys = [imageKey, thumbnailKey, jobs[0]!.rawResultKey!, jobs[1]!.rawResultKey!]
    await Promise.all(keys.map((key) => storage.putObject(key, Buffer.from(key), 'text/plain')))
    await prisma.receipt.create({
      data: {
        userId,
        currency: 'BYN',
        imageKey,
        thumbnailKey,
        deletedAt: deletedDays === null ? null : daysAgo(deletedDays),
        ...data,
        id,
        items: { create: { position: 0, name: 'Молоко', totalPriceMinor: 100 } },
        jobs: { create: jobs },
      },
    })
    return { id, keys }
  }

  function snapshot(ids: string[]) {
    return Promise.all(
      ids.map(async (id) => {
        const receipt = await prisma.receipt.findUnique({
          where: { id },
          include: { items: true, jobs: { orderBy: { id: 'asc' } } },
        })
        if (!receipt) return null
        const keys = [
          receipt.imageKey,
          receipt.thumbnailKey,
          ...receipt.jobs.map((job) => job.rawResultKey),
        ].filter((key): key is string => key !== null)
        const files = await Promise.all(
          keys.map((key) =>
            storage.getObject(key).then(
              (body) => body.toString('base64'),
              (error: { name?: string }) => {
                if (error.name === 'NoSuchKey') return null
                throw error
              },
            ),
          ),
        )
        return { receipt, files }
      }),
    )
  }

  async function expectPurged(receipt: { id: string; keys: string[] }) {
    expect(await prisma.receipt.findUnique({ where: { id: receipt.id } })).toBeNull()
    expect(await prisma.receiptItem.count({ where: { receiptId: receipt.id } })).toBe(0)
    expect(await prisma.processingJob.count({ where: { receiptId: receipt.id } })).toBe(0)
    for (const key of receipt.keys) {
      await expect(storage.getObject(key)).rejects.toMatchObject({ name: 'NoSuchKey' })
    }
  }

  it('purges only expired receipts and preserves other users and shared data', async () => {
    const userId = users[0]!
    const merchant = await prisma.merchant.create({
      data: { userId, name: 'Магазин', normalizedName: 'магазин' },
    })
    const category = await prisma.category.create({
      data: { userId, slug: 'custom', nameKey: 'custom', icon: 'tag', color: 'x', isSystem: false },
    })
    const fileSha256 = 'a'.repeat(64)
    const expired = await seed(31, 0, { merchantId: merchant.id, fileSha256 })
    const reuploaded = await seed(null, 0, { fileSha256 })
    for (const i of [0, 1]) {
      await storage.putObject(
        reuploaded.keys[i]!,
        await storage.getObject(expired.keys[i]!),
        'text/plain',
      )
    }
    await prisma.receiptItem.updateMany({
      where: { receiptId: expired.id },
      data: { categoryId: category.id },
    })
    const expiredOther = await seed(31, 1)
    const kept = [
      reuploaded,
      await seed(29, 0),
      await seed(29, 1),
      await seed(null, 0, { createdAt: daysAgo(400) }),
      await seed(null, 1, { createdAt: daysAgo(400) }),
    ].map((receipt) => receipt.id)
    const manual = await prisma.receipt.create({
      data: {
        userId,
        currency: 'BYN',
        entryMode: EntryMode.MANUAL,
        deletedAt: daysAgo(31),
        items: { create: { position: 0, name: 'Хлеб', totalPriceMinor: 100 } },
      },
    })
    const missingFiles = await seed(31, 1)
    await storage.deleteObject(missingFiles.keys[0]!)
    await storage.deleteObject(missingFiles.keys[3]!)

    const shared = () =>
      Promise.all([
        prisma.user.findMany({ orderBy: { id: 'asc' } }),
        prisma.merchant.findMany(),
        prisma.category.findMany({ orderBy: { id: 'asc' } }),
      ])
    const before = await snapshot(kept)
    const sharedBefore = await shared()

    await purgeDeletedReceipts(prisma, storage)

    for (const receipt of [expired, expiredOther, missingFiles]) await expectPurged(receipt)
    await expectPurged({ id: manual.id, keys: [] })
    expect(await snapshot(kept)).toEqual(before)
    expect(await shared()).toEqual(sharedBefore)

    await purgeDeletedReceipts(prisma, storage)
    expect(await snapshot(kept)).toEqual(before)
    expect(await prisma.receipt.count()).toBe(kept.length)
  })

  it('processes multiple batches and retries receipts after a storage error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const failing = await seed(31, 0, { id: '00000000-0000-4000-8000-000000000001' })
    const other = await seed(31, 1)
    const kept = await seed(29, 1)
    const lastId = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
    const lastImage = storage.receiptImageKey(users[1]!, lastId)
    await storage.putObject(lastImage, Buffer.from('last'), 'image/jpeg')
    const batch: Prisma.ReceiptCreateManyInput[] = Array.from({ length: 205 }, (_, i) => ({
      userId: users[i % 2]!,
      currency: 'BYN',
      entryMode: EntryMode.MANUAL,
      deletedAt: daysAgo(31),
    }))
    batch.push({
      id: lastId,
      userId: users[1]!,
      currency: 'BYN',
      imageKey: lastImage,
      deletedAt: daysAgo(31),
    })
    await prisma.receipt.createMany({ data: batch })
    const before = await snapshot([kept.id])
    const original = storage.deleteObject.bind(storage)
    const spy = vi.spyOn(storage, 'deleteObject').mockImplementation(async (key) => {
      if (key === failing.keys[2]) throw new Error('storage unavailable')
      await original(key)
    })

    await purgeDeletedReceipts(prisma, storage)

    await expectPurged(other)
    expect((await prisma.receipt.findMany()).map((receipt) => receipt.id).sort()).toEqual(
      [failing.id, kept.id].sort(),
    )
    expect(await prisma.receiptItem.count({ where: { receiptId: failing.id } })).toBe(1)
    expect(await prisma.processingJob.count({ where: { receiptId: failing.id } })).toBe(3)
    await expect(storage.getObject(failing.keys[0]!)).rejects.toMatchObject({ name: 'NoSuchKey' })
    expect((await storage.getObject(failing.keys[2]!)).toString()).toBe(failing.keys[2])
    expect(await snapshot([kept.id])).toEqual(before)

    await expect(storage.getObject(lastImage)).rejects.toMatchObject({ name: 'NoSuchKey' })

    spy.mockRestore()
    await purgeDeletedReceipts(prisma, storage)
    await expectPurged(failing)
    expect(await snapshot([kept.id])).toEqual(before)
    expect(await prisma.receipt.count()).toBe(1)
  })

  it('schedules a single daily job across restarts alongside stuck job maintenance', async () => {
    const redisUrl = loadEnv().REDIS_URL
    const control = new Queue(PURGE_DELETED_RECEIPTS, { connection: { url: redisUrl } })
    await control.pause()
    const stuck = await startStuckProcessingJobsWorker(prisma, redisUrl)
    let scheduled = await startPurgeDeletedReceiptsWorker(prisma, storage, redisUrl)
    try {
      await scheduled.close()
      scheduled = await startPurgeDeletedReceiptsWorker(prisma, storage, redisUrl)
      const schedulers = await scheduled.queue.getJobSchedulers()
      expect(schedulers).toHaveLength(1)
      expect(schedulers[0]).toMatchObject({
        key: PURGE_DELETED_RECEIPTS,
        name: PURGE_DELETED_RECEIPTS,
        every: DAY_MS,
      })
      expect(await stuck.queue.getJobSchedulers()).toMatchObject([
        { key: FAIL_STUCK_PROCESSING_JOBS, every: 10 * 60 * 1000 },
      ])

      const expired = await seed(31)
      const done = once(scheduled.worker, 'completed') as Promise<[Job]>
      await control.resume()
      const [job] = await done
      expect(job.name).toBe(PURGE_DELETED_RECEIPTS)
      await expectPurged(expired)
      const delayed = await scheduled.queue.getDelayed()
      expect(delayed).toHaveLength(1)
      expect(delayed[0]!.delay).toBeGreaterThan(DAY_MS - 60 * 1000)
      expect(delayed[0]!.delay).toBeLessThanOrEqual(DAY_MS)
    } finally {
      await scheduled.close()
      await stuck.close()
      await control.close()
    }
    expect(scheduled.worker.isRunning()).toBe(false)
  })
})
