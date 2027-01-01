import { describe, expect, it, vi } from 'vitest'
import jwt from 'jsonwebtoken'
import { loadEnv } from '../config/env.schema'
import type { PrismaService } from '../prisma/prisma.service'
import { RateLimitService } from './rate-limit.service'
import { SessionService } from './session.service'

const env = loadEnv({
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://x',
  REDIS_URL: 'redis://x',
  JWT_ACCESS_SECRET: 'x'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  EXTRACTOR_BASE_URL: 'https://openrouter.ai/api/v1',
})

const tokens = new RateLimitService({} as never)

function createService(session: Record<string, unknown> | null = null) {
  const sessionRepo = {
    create: vi.fn(async (_args: { data: Record<string, unknown> }) => ({})),
    findUnique: vi.fn(async () => session),
    update: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
  }
  const prisma = {
    session: sessionRepo,
    $transaction: vi.fn(async (fn: (tx: { session: typeof sessionRepo }) => Promise<unknown>) =>
      fn({ session: sessionRepo }),
    ),
  }
  const service = new SessionService(env, prisma as unknown as PrismaService, tokens)
  return { service, prisma }
}

const activeSession = {
  id: 'session-1',
  userId: 'user-1',
  family: 'family-1',
  revokedAt: null,
  expiresAt: new Date(Date.now() + 60_000),
}

describe('SessionService access tokens', () => {
  it('signs a token that verifies back to the user', () => {
    const { service } = createService()
    const token = service.createAccessToken('user-1', 'kate@example.com')
    expect(service.verifyAccessToken(token)).toEqual({
      userId: 'user-1',
      email: 'kate@example.com',
    })
  })

  it('sets the configured lifetime', () => {
    const { service } = createService()
    const payload = jwt.decode(service.createAccessToken('user-1', 'a@b.cc')) as jwt.JwtPayload
    expect(payload.exp! - payload.iat!).toBe(15 * 60)
  })

  it('rejects tokens signed with another secret or expired', () => {
    const { service } = createService()
    const foreign = jwt.sign({ sub: 'user-1' }, 'y'.repeat(16))
    const expired = jwt.sign({ sub: 'user-1' }, env.JWT_ACCESS_SECRET, { expiresIn: -10 })
    expect(() => service.verifyAccessToken(foreign)).toThrow()
    expect(() => service.verifyAccessToken(expired)).toThrow()
    expect(() => service.verifyAccessToken('garbage')).toThrow()
  })

  it('rejects a token without a subject', () => {
    const { service } = createService()
    const token = jwt.sign({ email: 'a@b.cc' }, env.JWT_ACCESS_SECRET)
    expect(() => service.verifyAccessToken(token)).toThrow('INVALID_TOKEN')
  })
})

describe('SessionService refresh sessions', () => {
  it('stores only the hash of a new refresh token', async () => {
    const { service, prisma } = createService()
    const refreshToken = await service.createSession('user-1', 'agent', 'ip-hash')

    const data = prisma.session.create.mock.calls[0]![0].data
    expect(data.userId).toBe('user-1')
    expect(data.tokenHash).toBe(tokens.hashToken(refreshToken))
    expect(data.tokenHash).not.toBe(refreshToken)
    expect(data.userAgent).toBe('agent')
  })

  it('rotates an active session within the same family', async () => {
    const { service, prisma } = createService(activeSession)
    const result = await service.rotateSession('old-token')

    expect(result.userId).toBe('user-1')
    expect(result.refreshToken).not.toBe('old-token')
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: { id: 'session-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
    expect(prisma.session.create.mock.calls[0]![0].data).toMatchObject({
      family: 'family-1',
      rotatedFrom: 'session-1',
      tokenHash: tokens.hashToken(result.refreshToken),
    })
  })

  it('revokes the whole family when a concurrent rotation already spent the token', async () => {
    const { service, prisma } = createService(activeSession)
    prisma.session.updateMany.mockResolvedValueOnce({ count: 0 })
    await expect(service.rotateSession('raced')).rejects.toThrow('AUTH_SESSION_REVOKED')
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: { family: 'family-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
    expect(prisma.session.create).not.toHaveBeenCalled()
  })

  it('revokes the whole family when a revoked token is reused', async () => {
    const { service, prisma } = createService({ ...activeSession, revokedAt: new Date() })
    await expect(service.rotateSession('stolen')).rejects.toThrow('AUTH_SESSION_REVOKED')
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: { family: 'family-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
    expect(prisma.session.create).not.toHaveBeenCalled()
  })

  it('rejects unknown and expired refresh tokens', async () => {
    await expect(createService(null).service.rotateSession('missing')).rejects.toThrow(
      'AUTH_SESSION_EXPIRED',
    )
    const expired = createService({ ...activeSession, expiresAt: new Date(Date.now() - 1) })
    await expect(expired.service.rotateSession('expired')).rejects.toThrow('AUTH_SESSION_EXPIRED')
    expect(expired.prisma.session.create).not.toHaveBeenCalled()
  })

  it('revokes a session by its refresh token', async () => {
    const { service, prisma } = createService()
    await service.revokeByRefreshToken('token')
    expect(prisma.session.updateMany).toHaveBeenCalledWith({
      where: { tokenHash: tokens.hashToken('token'), revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    })
  })
})
