import { describe, expect, it, vi } from 'vitest'
import type { RedisService } from '../redis/redis.service'
import { RateLimitService } from './rate-limit.service'
import { UploadRateLimitService } from '../receipts/upload-rate-limit.service'

function redisWithCounts(counts: Record<string, number>) {
  return {
    getCount: vi.fn(async (key: string) => counts[key] ?? 0),
    incrementWithExpire: vi.fn(async (key: string) => {
      counts[key] = (counts[key] ?? 0) + 1
      return counts[key]
    }),
  }
}

describe('RateLimitService', () => {
  it('blocks login after five recorded failures', async () => {
    const redis = redisWithCounts({})
    const service = new RateLimitService(redis as unknown as RedisService)

    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(service.assertLoginAllowed('a@b.cc', '1.1.1.1')).resolves.toBeUndefined()
      await service.recordLoginFailure('a@b.cc', '1.1.1.1')
    }
    await expect(service.assertLoginAllowed('a@b.cc', '1.1.1.1')).rejects.toThrow('RATE_LIMITED')
    expect(redis.incrementWithExpire).toHaveBeenCalledWith('login:email:a@b.cc', 900)
    expect(redis.incrementWithExpire).toHaveBeenCalledWith('login:ip:1.1.1.1', 900)
  })

  it('blocks when only the IP limit is exceeded', async () => {
    const redis = redisWithCounts({ 'login:ip:1.1.1.1': 5 })
    const service = new RateLimitService(redis as unknown as RedisService)
    await expect(service.assertLoginAllowed('other@b.cc', '1.1.1.1')).rejects.toThrow(
      'RATE_LIMITED',
    )
  })

  it('rate limits registration per IP', async () => {
    const redis = redisWithCounts({})
    const service = new RateLimitService(redis as unknown as RedisService)

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(service.assertRegisterAllowed('2.2.2.2', 2)).resolves.toBeUndefined()
    }
    await expect(service.assertRegisterAllowed('2.2.2.2', 2)).rejects.toThrow('RATE_LIMITED')
    expect(redis.incrementWithExpire).toHaveBeenCalledWith('register:ip:2.2.2.2', 3600)
  })

  it('hashes tokens and IPs with sha256', () => {
    const service = new RateLimitService({} as RedisService)
    expect(service.hashToken('token')).toMatch(/^[0-9a-f]{64}$/)
    expect(service.hashToken('token')).toBe(service.hashToken('token'))
    expect(service.hashIp('127.0.0.1')).toMatch(/^[0-9a-f]{64}$/)
  })

  it('generates unique url-safe refresh tokens', () => {
    const service = new RateLimitService({} as RedisService)
    const a = service.generateRefreshToken()
    const b = service.generateRefreshToken()
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})

describe('UploadRateLimitService', () => {
  it('blocks uploads above the hourly limit', async () => {
    const redis = redisWithCounts({ 'upload:user:user-1': 2 })
    const service = new UploadRateLimitService(
      redis as unknown as RedisService,
      {
        UPLOAD_RATE_PER_HOUR: 2,
      } as never,
    )

    await expect(service.assertAllowed('user-1')).rejects.toMatchObject({
      code: 'RATE_LIMIT_EXCEEDED',
      status: 429,
    })
    expect(redis.incrementWithExpire).toHaveBeenCalledWith('upload:user:user-1', 3600)
  })

  it('allows uploads up to the limit', async () => {
    const redis = redisWithCounts({ 'upload:user:user-1': 1 })
    const service = new UploadRateLimitService(
      redis as unknown as RedisService,
      {
        UPLOAD_RATE_PER_HOUR: 2,
      } as never,
    )
    await expect(service.assertAllowed('user-1')).resolves.toBeUndefined()
  })
})
