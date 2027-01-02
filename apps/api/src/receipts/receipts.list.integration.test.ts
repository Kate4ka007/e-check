import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { ReceiptListResponseSchema } from '@receipt-tracker/contracts'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createTestApp } from '../test/create-test-app'
import {
  disconnectTestPrisma,
  ensureSystemCategories,
  getTestPrisma,
  resetTestData,
} from '../test/test-db'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

describe('receipt list integration', () => {
  let app: INestApplication
  const users: { agent: ReturnType<typeof request.agent>; userId: string }[] = []
  let merchants: string[] = []
  let groceryId: string
  const prisma = getTestPrisma()

  async function get(query: Record<string, string | number> = {}, user = 0) {
    const res = await users[user]!.agent.get('/api/v1/receipts').query(query).expect(200)
    expect(res.body.items.every((item: object) => !('items' in item))).toBe(true)
    return ReceiptListResponseSchema.parse(res.body)
  }

  async function expectIds(query: Record<string, string | number>, expected: number[]) {
    const list = await get(query)
    expect(list.items.map((item) => item.id).sort()).toEqual(expected.map(id).sort())
  }

  beforeAll(async () => {
    await resetTestData()
    await ensureSystemCategories()
    app = await createTestApp()
    for (let i = 0; i < 3; i++) {
      const agent = request.agent(app.getHttpServer())
      const res = await agent
        .post('/api/v1/auth/register')
        .send({
          email: i + '@example.com',
          password: 'test-password-123',
          timezone: 'UTC',
          baseCurrency: 'BYN',
        })
        .expect(201)
      users.push({ agent, userId: res.body.id as string })
    }
    merchants = [randomUUID(), randomUUID(), randomUUID()]
    await prisma.merchant.createMany({
      data: ['Северный Магазин', 'LIDL 2% A_B\\', 'Северный Магазин'].map((name, i) => ({
        id: merchants[i]!,
        userId: users[i === 2 ? 1 : 0]!.userId,
        name,
        normalizedName: name.toLowerCase(),
      })),
    })
    groceryId = (
      await prisma.category.findFirstOrThrow({
        where: { slug: 'groceries', userId: null },
      })
    ).id

    const rows = [
      ['2026-08-01', 100, 0, 'DRAFT', 'PENDING'],
      ['2026-08-02', 200, 0, 'CONFIRMED', 'COMPLETED'],
      ['2026-08-02', 200, 1, 'CONFIRMED', 'COMPLETED'],
      ['2026-08-03', 300, 1, 'DRAFT', 'FAILED'],
      [null, null, null, 'DRAFT', 'SKIPPED'],
      [null, null, null, 'CONFIRMED', 'COMPLETED'],
    ] as const
    await prisma.receipt.createMany({
      data: rows.map(([date, total, merchant, status, processingStatus], i) => ({
        id: id(i + 1),
        userId: users[0]!.userId,
        purchasedAt: date ? new Date(date) : null,
        totalMinor: total,
        merchantId: merchant === null ? null : merchants[merchant]!,
        status,
        processingStatus,
        currency: 'BYN',
        thumbnailKey: i === 0 ? 'test/thumbnail.jpg' : null,
        createdAt: new Date(Date.UTC(2026, 8, 1, Math.floor(i / 2))),
      })),
    })
    await prisma.receipt.createMany({
      data: [
        { id: id(7), userId: users[0]!.userId, status: 'ARCHIVED' as const },
        { id: id(8), userId: users[0]!.userId, deletedAt: new Date() },
        { id: id(9), userId: users[0]!.userId, status: 'ARCHIVED' as const, deletedAt: new Date() },
        { id: id(10), userId: users[1]!.userId },
        { id: id(11), userId: users[1]!.userId },
      ].map((row, i) => ({
        ...row,
        currency: 'BYN',
        purchasedAt: new Date(i < 3 ? '2026-09-01' : '2026-07-01'),
        totalMinor: 200,
        merchantId: merchants[i < 3 ? 0 : 2]!,
      })),
    })
    await prisma.receiptItem.createMany({
      data: [1, 1, 2, 3, 3, 7, 8, 10, 11].map((n, position) => ({
        receiptId: id(n),
        name:
          ['МОЛОКО', 'МОЛОКО 200 ACB', 'МОЛОКО % _ \\', 'Северный хлеб', 'Билет'][position] ??
          'МОЛОКО',
        categoryId: position === 2 || position === 4 ? null : groceryId,
        position,
        totalPriceMinor: 100,
      })),
    })
  })

  afterAll(async () => {
    await resetTestData()
    await app.close()
    await disconnectTestPrisma()
  })

  it('returns an empty list and requires authentication', async () => {
    expect(await get({}, 2)).toEqual({ items: [], nextCursor: null, hasMore: false })
    await request(app.getHttpServer()).get('/api/v1/receipts').expect(401)
  })

  it('paginates every sort order with ties and nulls', async () => {
    const defaults = await get()
    expect(defaults.items.map((item) => item.id)).toEqual([4, 3, 2, 1, 6, 5].map(id))
    expect(defaults).toMatchObject({ nextCursor: null, hasMore: false })
    const first = defaults.items.find((item) => item.id === id(1))!
    expect(first.thumbnailUrl).toContain('test/thumbnail.jpg')
    expect(first.itemCount).toBe(2)

    for (const sort of ['purchasedAt', 'totalMinor', 'createdAt']) {
      for (const order of ['asc', 'desc']) {
        const expected =
          order === 'asc'
            ? [1, 2, 3, 4, 5, 6]
            : sort === 'createdAt'
              ? [6, 5, 4, 3, 2, 1]
              : [4, 3, 2, 1, 6, 5]
        const seen: string[] = []
        let cursor: string | null = null
        do {
          const page = await get({ sort, order, limit: 1, ...(cursor ? { cursor } : {}) })
          seen.push(...page.items.map((item) => item.id))
          expect(page.hasMore).toBe(page.nextCursor !== null)
          cursor = page.nextCursor
        } while (cursor && seen.length <= 6)
        expect(seen).toEqual(expected.map(id))
      }
    }
  })

  it('filters, searches and applies inclusive date bounds', async () => {
    const cases: [Record<string, string>, number[]][] = [
      [{ from: '2026-08-02' }, [2, 3, 4]],
      [{ to: '2026-08-02' }, [1, 2, 3]],
      [{ from: '2026-08-02', to: '2026-08-02' }, [2, 3]],
      [{ status: 'DRAFT' }, [1, 4, 5]],
      [{ status: 'CONFIRMED' }, [2, 3, 6]],
      [{ status: 'ARCHIVED' }, [7]],
      [{ processingStatus: 'COMPLETED' }, [2, 3, 6]],
      [{ merchantId: merchants[0]! }, [1, 2]],
      [{ categoryId: 'groceries' }, [1, 3]],
      [{ categoryId: groceryId }, [1, 3]],
      [{ search: 'северный' }, [1, 2, 3]],
      [{ search: 'lid' }, [3, 4]],
      [{ search: 'молОКо' }, [1, 2]],
      [{ search: '' }, [1, 2, 3, 4, 5, 6]],
      [{ categoryId: 'groceries', search: 'lidl', status: 'DRAFT' }, []],
    ]
    for (const [query, expected] of cases) await expectIds(query, expected)
    const combined =
      'from=2026-08-01&to=2026-08-03&status=DRAFT&processingStatus=PENDING' +
      '&categoryId=groceries&search=lid'
    await expectIds(Object.fromEntries(new URLSearchParams(combined)), [])
    await expectIds(
      {
        ...Object.fromEntries(new URLSearchParams(combined)),
        merchantId: merchants[0]!,
        search: 'молоко',
      },
      [1],
    )
    const page = await get({ search: 'молоко', limit: 1 })
    await expectIds({ search: 'молоко', limit: 1, cursor: page.nextCursor! }, [1])
  })

  it('matches %, _ and backslashes in search literally', async () => {
    const cases: [string, number[]][] = [
      ['2%', [3, 4]],
      ['%', [2, 3, 4]],
      ['_', [2, 3, 4]],
      ['a_b', [3, 4]],
      ['\\', [2, 3, 4]],
    ]
    for (const [search, expected] of cases) await expectIds({ search }, expected)
  })

  it('rejects invalid parameters and cursors', async () => {
    const cursor = { value: '2026-08-01T00:00:00.000Z', id: id(1) }
    const invalid = (
      'limit= limit=0 limit=101 limit=1.5 limit=abc limit=1&limit=2 cursor= cursor=!!! ' +
      'cursor=YWJj from=2026-02-30 from=01.08.2026 to=bad from=2026-08-03&to=2026-08-02 ' +
      'status=UNKNOWN status=DRAFT&status=CONFIRMED processingStatus=UNKNOWN merchantId=bad ' +
      'categoryId=bad search=a&search=b sort=id order=up'
    )
      .split(' ')
      .concat(
        'cursor=' + encode(null),
        'cursor=' + encode({ ...cursor, id: 'bad' }),
        'cursor=' + encode({ ...cursor, value: 'bad' }),
        'cursor=' + encode({ ...cursor, value: null }) + '&sort=createdAt',
        'cursor=' + encode({ ...cursor, value: 2 ** 31 }) + '&sort=totalMinor',
      )
    for (const query of invalid) {
      const res = await users[0]!.agent.get('/api/v1/receipts?' + query)
      expect([query, res.status, res.body.code]).toEqual([query, 422, 'VALIDATION_FAILED'])
    }
  })

  it('rejects null characters in search and keeps normal search working', async () => {
    for (const query of ['search=%00', 'search=a%00b', 'search=%00a', 'search=a%00']) {
      const res = await users[0]!.agent.get('/api/v1/receipts?' + query).expect(422)
      expect(res.body).toEqual({
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed',
        details: { search: ['Поиск не должен содержать нулевой символ'] },
        requestId: expect.any(String),
      })
    }
    await expectIds({ search: 'северный' }, [1, 2, 3])
    await expectIds({ search: 'lid' }, [3, 4])
    await expectIds({ search: '' }, [1, 2, 3, 4, 5, 6])
  })

  it('isolates users and continues after hard deletion of the cursor receipt', async () => {
    const a = await get({ limit: 1 })
    const b = await get({ limit: 1 }, 1)
    expect((await get({ cursor: a.nextCursor! }, 1)).items.map((item) => item.id).sort()).toEqual(
      [10, 11].map(id),
    )
    await expectIds({ cursor: b.nextCursor! }, [6, 5])
    await expectIds({ merchantId: merchants[2]! }, [])
    const foreign = await get(
      { merchantId: merchants[0]!, categoryId: 'groceries', search: 'молоко', status: 'ARCHIVED' },
      1,
    )
    expect(foreign.items).toEqual([])
    expect((await get({ cursor: a.nextCursor! }, 2)).items).toEqual([])

    const deleted = await prisma.receipt.findUniqueOrThrow({ where: { id: id(4) } })
    await prisma.receipt.delete({ where: { id: id(4) } })
    await expectIds({ cursor: a.nextCursor!, from: '2026-08-01' }, [1, 2, 3])
    await prisma.receipt.create({ data: { ...deleted, fieldSources: {} } })
  })
})
