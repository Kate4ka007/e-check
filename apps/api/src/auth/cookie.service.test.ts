import { describe, expect, it, vi } from 'vitest'
import type { Response } from 'express'
import { loadEnv } from '../config/env.schema'
import { ACCESS_COOKIE, CookieService, REFRESH_COOKIE } from './cookie.service'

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

function response() {
  return { cookie: vi.fn(), clearCookie: vi.fn() } as unknown as Response & {
    cookie: ReturnType<typeof vi.fn>
    clearCookie: ReturnType<typeof vi.fn>
  }
}

describe('CookieService', () => {
  it('sets httpOnly cookies with the refresh cookie limited to the refresh path', () => {
    const res = response()
    new CookieService(loadEnv(baseEnv)).setAuthCookies(res, 'access', 'refresh')

    expect(res.cookie).toHaveBeenCalledWith(
      ACCESS_COOKIE,
      'access',
      expect.objectContaining({
        httpOnly: true,
        secure: false,
        sameSite: 'lax',
        domain: 'localhost',
        path: '/',
        maxAge: 15 * 60_000,
      }),
    )
    expect(res.cookie).toHaveBeenCalledWith(
      REFRESH_COOKIE,
      'refresh',
      expect.objectContaining({ path: '/api/v1/auth/refresh', maxAge: 30 * 86_400_000 }),
    )
  })

  it('marks cookies secure and omits an empty domain', () => {
    const res = response()
    new CookieService(
      loadEnv({ ...baseEnv, COOKIE_SECURE: 'true', COOKIE_DOMAIN: '' }),
    ).setAuthCookies(res, 'access', 'refresh')
    const options = res.cookie.mock.calls[0]?.[2] as Record<string, unknown>
    expect(options.secure).toBe(true)
    expect(options).not.toHaveProperty('domain')
  })

  it('clears both cookies on their own paths', () => {
    const res = response()
    new CookieService(loadEnv(baseEnv)).clearAuthCookies(res)
    expect(res.clearCookie).toHaveBeenCalledWith(
      ACCESS_COOKIE,
      expect.objectContaining({ path: '/' }),
    )
    expect(res.clearCookie).toHaveBeenCalledWith(
      REFRESH_COOKIE,
      expect.objectContaining({ path: '/api/v1/auth/refresh' }),
    )
  })
})
