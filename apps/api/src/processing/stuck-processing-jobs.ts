import { Queue, Worker } from 'bullmq'
import { JobStatus, ProcessingStatus, type PrismaClient } from '../generated/prisma'
import { RECEIPT_QUEUE_DEFAULT_JOB_OPTIONS } from '../receipts/receipt-queue.config'

export const MAINTENANCE_QUEUE = 'maintenance'
export const FAIL_STUCK_PROCESSING_JOBS = 'fail-stuck-processing-jobs'

export async function failStuckProcessingJobs(prisma: PrismaClient): Promise<void> {
  const now = new Date()

  await prisma.$transaction(async (tx) => {
    const jobs = await tx.processingJob.updateManyAndReturn({
      where: {
        status: JobStatus.ACTIVE,
        createdAt: { lt: new Date(now.getTime() - 5 * 60 * 1000) },
      },
      data: {
        status: JobStatus.FAILED,
        finishedAt: now,
        errorCode: 'PROCESSING_TIMEOUT',
        errorMessage: 'Receipt recognition timed out. Restart recognition to try again.',
      },
      select: { receiptId: true },
    })

    await tx.receipt.updateMany({
      where: {
        id: { in: jobs.map((job) => job.receiptId) },
        processingStatus: ProcessingStatus.PROCESSING,
      },
      data: { processingStatus: ProcessingStatus.FAILED },
    })
  })
}

export async function startStuckProcessingJobsWorker(prisma: PrismaClient, redisUrl: string) {
  const queue = new Queue(MAINTENANCE_QUEUE, {
    connection: { url: redisUrl },
    defaultJobOptions: RECEIPT_QUEUE_DEFAULT_JOB_OPTIONS,
  })
  const worker = new Worker(
    MAINTENANCE_QUEUE,
    async () => {
      await failStuckProcessingJobs(prisma)
    },
    { connection: { url: redisUrl } },
  )

  worker.on('failed', (job, error) => {
    console.error(`Job ${job?.id} failed:`, error.message)
  })

  await queue.upsertJobScheduler(
    FAIL_STUCK_PROCESSING_JOBS,
    { every: 10 * 60 * 1000 },
    { name: FAIL_STUCK_PROCESSING_JOBS },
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
