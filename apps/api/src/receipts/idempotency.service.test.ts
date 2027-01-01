import { describe, expect, it, vi } from 'vitest'
import type { PrismaService } from '../prisma/prisma.service'
import { IdempotencyService } from './idempotency.service'

const body = { receiptId: 'r1', processingStatus: 'PENDING', duplicate: false }

function createService(record: Record<string, unknown> | null) {
  const prisma = {
    idempotencyKey: {
      findUnique: vi.fn(async () => record),
      create: vi.fn(async (_args: { data: Record<string, unknown> & { expiresAt: Date } }) => ({})),
    },
  }
  return { service: new IdempotencyService(prisma as unknown as PrismaService), prisma }
}

const stored = {
  key: 'key-1',
  userId: 'user-1',
  endpoint: 'POST /receipts',
  requestHash: 'hash-1',
  statusCode: 202,
  responseBody: body,
  expiresAt: new Date(Date.now() + 60_000),
}

describe('IdempotencyService.read', () => {
  it('returns the stored response for the same user and endpoint', async () => {
    const { service } = createService(stored)
    await expect(service.read('key-1', 'user-1', 'POST /receipts')).resolves.toEqual({
      statusCode: 202,
      body,
    })
  })

  it('returns null for missing or expired keys', async () => {
    await expect(
      createService(null).service.read('key-1', 'user-1', 'POST /receipts'),
    ).resolves.toBe(null)
    const expired = createService({ ...stored, expiresAt: new Date(Date.now() - 1) })
    await expect(expired.service.read('key-1', 'user-1', 'POST /receipts')).resolves.toBeNull()
  })

  it('rejects a key used by another user or endpoint', async () => {
    const { service } = createService(stored)
    await expect(service.read('key-1', 'user-2', 'POST /receipts')).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      status: 409,
    })
    await expect(service.read('key-1', 'user-1', 'POST /receipts/manual')).rejects.toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
    })
  })
})

describe('IdempotencyService.assertNotReused', () => {
  it('allows the same payload and rejects a different one', async () => {
    const { service } = createService(stored)
    await expect(
      service.assertNotReused('key-1', 'user-1', 'POST /receipts', 'hash-1'),
    ).resolves.toBeUndefined()
    await expect(
      service.assertNotReused('key-1', 'user-1', 'POST /receipts', 'hash-2'),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED', status: 409 })
  })

  it('ignores expired keys even with a different payload', async () => {
    const { service } = createService({ ...stored, expiresAt: new Date(Date.now() - 1) })
    await expect(
      service.assertNotReused('key-1', 'user-1', 'POST /receipts', 'hash-2'),
    ).resolves.toBeUndefined()
  })
})

describe('IdempotencyService.save', () => {
  it('stores the response with a 24 hour expiry', async () => {
    const { service, prisma } = createService(null)
    const before = Date.now()
    await service.save('key-1', 'user-1', 'POST /receipts', 'hash-1', 202, body as never)

    const data = prisma.idempotencyKey.create.mock.calls[0]![0].data
    expect(data).toMatchObject({ key: 'key-1', userId: 'user-1', requestHash: 'hash-1' })
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 24 * 60 * 60 * 1000)
  })
})
