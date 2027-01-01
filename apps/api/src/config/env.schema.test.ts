import { describe, expect, it } from 'vitest'
import { loadEnv } from './env.schema'

const baseEnv = {
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://x',
  REDIS_URL: 'redis://x',
  JWT_ACCESS_SECRET: 'x'.repeat(16),
  S3_ENDPOINT: 'http://localhost:9000',
  S3_BUCKET: 'b',
  S3_ACCESS_KEY: 'k',
  S3_SECRET_KEY: 's',
  EXTRACTOR_BASE_URL: 'https://openrouter.ai/api/v1',
}

describe('loadEnv', () => {
  it('applies defaults and converts token lifetimes to milliseconds', () => {
    const env = loadEnv(baseEnv)
    expect(env.NODE_ENV).toBe('development')
    expect(env.PORT).toBe(3001)
    expect(env.EXTRACTOR_KIND).toBe('mock')
    expect(env.COOKIE_SECURE).toBe(false)
    expect(env.S3_FORCE_PATH_STYLE).toBe(true)
    expect(env.OCR_FALLBACK_TO_VISION).toBe(true)
    expect(env.jwtAccessTtlMs).toBe(15 * 60_000)
    expect(env.refreshTtlMs).toBe(30 * 86_400_000)
  })

  it('parses every duration unit', () => {
    expect(loadEnv({ ...baseEnv, JWT_ACCESS_TTL: '500ms' }).jwtAccessTtlMs).toBe(500)
    expect(loadEnv({ ...baseEnv, JWT_ACCESS_TTL: '90s' }).jwtAccessTtlMs).toBe(90_000)
    expect(loadEnv({ ...baseEnv, JWT_ACCESS_TTL: '2h' }).jwtAccessTtlMs).toBe(7_200_000)
    expect(loadEnv({ ...baseEnv, REFRESH_TTL: '7d' }).refreshTtlMs).toBe(7 * 86_400_000)
  })

  it('rejects an invalid duration', () => {
    expect(() => loadEnv({ ...baseEnv, JWT_ACCESS_TTL: '15 minutes' })).toThrow(/Invalid duration/)
  })

  it('coerces numbers and booleans from strings', () => {
    const env = loadEnv({
      ...baseEnv,
      PORT: '4000',
      COOKIE_SECURE: 'true',
      OCR_FALLBACK_TO_VISION: 'false',
      REGISTRATION_ENABLED: 'false',
    })
    expect(env.PORT).toBe(4000)
    expect(env.COOKIE_SECURE).toBe(true)
    expect(env.OCR_FALLBACK_TO_VISION).toBe(false)
    expect(env.REGISTRATION_ENABLED).toBe(false)
  })

  it('rejects missing secrets and a short JWT secret', () => {
    const { DATABASE_URL: _databaseUrl, ...withoutDatabase } = baseEnv
    expect(() => loadEnv(withoutDatabase)).toThrow()
    expect(() => loadEnv({ ...baseEnv, JWT_ACCESS_SECRET: 'short' })).toThrow()
    expect(() => loadEnv({ ...baseEnv, EXTRACTOR_KIND: 'gpt' })).toThrow()
  })
})
