import { Queue, Worker } from 'bullmq'
import type { Prisma, PrismaClient } from '../generated/prisma'
import type { StorageService } from '../storage/storage.service'
import { RECEIPT_QUEUE_DEFAULT_JOB_OPTIONS } from './receipt-queue.config'

export const PURGE_DELETED_RECEIPTS = 'purge-deleted-receipts'

const BATCH_SIZE = 100
const DAY_MS = 24 * 60 * 60 * 1000

export async function purgeDeletedReceipts(prisma: PrismaClient, storage: StorageService) {
  const cutoff = new Date(Date.now() - 30 * DAY_MS)
  let pagination: Prisma.ReceiptWhereInput = {}

  while (true) {
    const receipts = await prisma.receipt.findMany({
      where: { deletedAt: { lt: cutoff }, ...pagination },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
      select: {
        id: true,
        imageKey: true,
        thumbnailKey: true,
        jobs: { select: { rawResultKey: true } },
      },
    })

    for (const receipt of receipts) {
      try {
        for (const key of [
          receipt.imageKey,
          receipt.thumbnailKey,
          ...receipt.jobs.map((job) => job.rawResultKey),
        ]) {
          if (key !== null) {
            await storage.deleteObject(key)
          }
        }
      } catch (error) {
        console.error(`Failed to delete files of receipt ${receipt.id}:`, error)
        continue
      }

      await prisma.receipt.delete({ where: { id: receipt.id, deletedAt: { lt: cutoff } } })
    }

    if (receipts.length < BATCH_SIZE) {
      return
    }
    pagination = { id: { gt: receipts[receipts.length - 1]!.id } }
  }
}

export async function startPurgeDeletedReceiptsWorker(
  prisma: PrismaClient,
  storage: StorageService,
  redisUrl: string,
) {
  const queue = new Queue(PURGE_DELETED_RECEIPTS, {
    connection: { url: redisUrl },
    defaultJobOptions: RECEIPT_QUEUE_DEFAULT_JOB_OPTIONS,
  })
  const worker = new Worker(
    PURGE_DELETED_RECEIPTS,
    async () => {
      await purgeDeletedReceipts(prisma, storage)
    },
    { connection: { url: redisUrl } },
  )

  worker.on('failed', (job, error) => {
    console.error(`Job ${job?.id} failed:`, error.message)
  })

  await queue.upsertJobScheduler(
    PURGE_DELETED_RECEIPTS,
    { every: DAY_MS },
    { name: PURGE_DELETED_RECEIPTS },
  )

  return {
    queue,
    worker,
    async close() {
      await worker.close()
      await queue.close()
    },
  }
}
