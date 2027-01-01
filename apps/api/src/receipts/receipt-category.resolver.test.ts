import { describe, expect, it, vi } from 'vitest'
import type { PrismaClient } from '../generated/prisma'
import { ReceiptCategoryResolver } from './receipt-category.resolver'

async function createResolver() {
  const prisma = {
    category: {
      findFirst: vi.fn(async ({ where }: { where: { slug: string } }) => ({
        id: 'uuid-' + where.slug,
        slug: where.slug,
      })),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
      findMany: vi.fn(async () => [
        { id: 'uuid-groceries', slug: 'groceries' },
        { id: 'uuid-other', slug: 'other' },
      ]),
    },
  }
  const resolver = await ReceiptCategoryResolver.create(prisma as unknown as PrismaClient)
  return { resolver, prisma }
}

describe('ReceiptCategoryResolver', () => {
  it('ensures system categories before loading them', async () => {
    const { prisma } = await createResolver()
    expect(prisma.category.findFirst).toHaveBeenCalled()
  })

  it('resolves a slug or a uuid to the database uuid', async () => {
    const { resolver } = await createResolver()
    expect(resolver.resolveDbId('groceries')).toBe('uuid-groceries')
    expect(resolver.resolveDbId('uuid-groceries')).toBe('uuid-groceries')
  })

  it('returns null for empty or unknown categories', async () => {
    const { resolver } = await createResolver()
    expect(resolver.resolveDbId(null)).toBeNull()
    expect(resolver.resolveDbId(undefined)).toBeNull()
    expect(resolver.resolveDbId('not-a-category')).toBeNull()
  })

  it('returns null for a known slug missing in the database', async () => {
    const { resolver } = await createResolver()
    expect(resolver.resolveDbId('transport')).toBeNull()
  })

  it('exposes system categories to the API as slugs', async () => {
    const { resolver } = await createResolver()
    expect(resolver.toApiId('uuid-groceries')).toBe('groceries')
    expect(resolver.toApiId('custom-id')).toBe('custom-id')
    expect(resolver.toApiId(null)).toBeNull()
  })
})
