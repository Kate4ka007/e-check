import { createHash, randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import jwt from 'jsonwebtoken'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createTestApp } from '../test/create-test-app'
import { disconnectTestPrisma, getTestPrisma, resetTestData } from '../test/test-db'
import { ACCESS_COOKIE, REFRESH_COOKIE } from './cookie.service'

function uniquePassword(): string {
  return `Tst-${randomUUID().slice(0, 12)}!9Xk`
}

async function registerUser(
  app: INestApplication,
  overrides: Partial<{
    email: string
    password: string
    timezone: string
    baseCurrency: string
  }> = {},
) {
  const body = {
    email: overrides.email ?? `edge-${randomUUID()}@example.com`,
    password: overrides.password ?? uniquePassword(),
    timezone: overrides.timezone ?? 'Europe/Minsk',
    baseCurrency: overrides.baseCurrency ?? 'BYN',
  }

  const response = await request(app.getHttpServer())
    .post('/api/v1/auth/register')
    .send(body)
    .expect(201)

  return { body, profile: response.body as { id: string; email: string } }
}

describe('auth edge cases integration', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterEach(async () => {
    await resetTestData()
  })

  afterAll(async () => {
    await app.close()
    await disconnectTestPrisma()
  })

  it('normalizes email and baseCurrency on registration', async () => {
    const rawEmail = `Upper-${randomUUID()}@Example.COM`
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: rawEmail,
        password: uniquePassword(),
        timezone: 'Europe/Minsk',
        baseCurrency: 'eur',
      })
      .expect(201)

    expect(response.body.email).toBe(rawEmail.toLowerCase())
    expect(response.body.baseCurrency).toBe('EUR')
  })

  it('rejects invalid registration payload with VALIDATION_FAILED', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        email: 'not-an-email',
        password: 'short',
        timezone: '',
        baseCurrency: 'EU',
      })
      .expect(422)

    expect(response.body.code).toBe('VALIDATION_FAILED')
    expect(response.body.details).toBeDefined()
  })

  it('rejects leaked password detected by HIBP check', async () => {
    const password = uniquePassword()
    const suffix = createHash('sha1').update(password).digest('hex').toUpperCase().slice(5)
    const originalFetch = globalThis.fetch
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      if (new URL(url).hostname === 'api.pwnedpasswords.com') {
        return Promise.resolve(new Response(`${suffix}:123\n`))
      }
      return originalFetch(input, init)
    }

    try {
      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          email: `pwned-${randomUUID()}@example.com`,
          password,
          timezone: 'Europe/Minsk',
          baseCurrency: 'BYN',
        })
        .expect(422)

      expect(response.body.code).toBe('AUTH_PASSWORD_TOO_WEAK')
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('rejects login with empty password as VALIDATION_FAILED', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@example.com', password: '' })
      .expect(422)

    expect(response.body.code).toBe('VALIDATION_FAILED')
  })

  it('returns AUTH_INVALID_CREDENTIALS for unknown email', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: `missing-${randomUUID()}@example.com`, password: uniquePassword() })
      .expect(401)

    expect(response.body.code).toBe('AUTH_INVALID_CREDENTIALS')
  })

  it('rate limits login after five failed attempts even when the sixth uses the right password', async () => {
    const { body } = await registerUser(app)

    for (let i = 0; i < 5; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: body.email, password: `wrong-${i}` })
        .expect(401)
    }

    const sixth = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: body.email, password: body.password })
      .expect(429)

    expect(sixth.body.code).toBe('RATE_LIMIT_EXCEEDED')
  })

  it('does not count successful logins against the login rate limit', async () => {
    const { body } = await registerUser(app)

    for (let i = 0; i < 6; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({ email: body.email, password: body.password })
        .expect(200)
    }
  })

  it('rate limits registration per forwarded client IP', async () => {
    for (let i = 0; i < 10; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .set('X-Forwarded-For', '203.0.113.20')
        .send({
          email: `rl-${i}-${randomUUID()}@example.com`,
          password: uniquePassword(),
          timezone: 'Europe/Minsk',
          baseCurrency: 'BYN',
        })
        .expect(201)
    }

    const blocked = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', '203.0.113.20')
      .send({
        email: `rl-blocked-${randomUUID()}@example.com`,
        password: uniquePassword(),
        timezone: 'Europe/Minsk',
        baseCurrency: 'BYN',
      })
      .expect(429)

    expect(blocked.body.code).toBe('RATE_LIMIT_EXCEEDED')
  })

  it('rejects /auth/refresh without cookie or with unknown token', async () => {
    const noCookie = await request(app.getHttpServer()).post('/api/v1/auth/refresh').expect(401)
    expect(noCookie.body.code).toBe('AUTH_SESSION_EXPIRED')

    const unknown = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', `${REFRESH_COOKIE}=unknown-refresh-token`)
      .expect(401)
    expect(unknown.body.code).toBe('AUTH_SESSION_EXPIRED')
  })

  it('rejects /auth/me with invalid or expired access token', async () => {
    const bad = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `${ACCESS_COOKIE}=not-a-jwt`)
      .expect(401)
    expect(bad.body.code).toBe('AUTH_SESSION_EXPIRED')

    const expired = jwt.sign(
      { sub: randomUUID(), email: 'a@example.com' },
      process.env.JWT_ACCESS_SECRET!,
      { expiresIn: -10 },
    )
    const expRes = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Cookie', `${ACCESS_COOKIE}=${expired}`)
      .expect(401)
    expect(expRes.body.code).toBe('AUTH_SESSION_EXPIRED')
  })

  it('returns 204 when logging out without cookies', async () => {
    await request(app.getHttpServer()).post('/api/v1/auth/logout').expect(204)
  })

  it('isolates sessions between two users when one logs out', async () => {
    const userA = await registerUser(app)
    const userB = await registerUser(app)
    const agentA = request.agent(app.getHttpServer())
    const agentB = request.agent(app.getHttpServer())

    await agentA
      .post('/api/v1/auth/login')
      .send({ email: userA.body.email, password: userA.body.password })
      .expect(200)
    await agentB
      .post('/api/v1/auth/login')
      .send({ email: userB.body.email, password: userB.body.password })
      .expect(200)

    await agentA.post('/api/v1/auth/logout').expect(204)
    await agentA.get('/api/v1/auth/me').expect(401)

    const meB = await agentB.get('/api/v1/auth/me').expect(200)
    expect(meB.body.email).toBe(userB.body.email)
  })

  it('returns AUTH_UNAUTHENTICATED when the user is soft-deleted', async () => {
    const { body, profile } = await registerUser(app)
    const agent = request.agent(app.getHttpServer())
    await agent
      .post('/api/v1/auth/login')
      .send({ email: body.email, password: body.password })
      .expect(200)

    await getTestPrisma().user.update({
      where: { id: profile.id },
      data: { deletedAt: new Date() },
    })

    const res = await agent.get('/api/v1/auth/me').expect(401)
    expect(res.body.code).toBe('AUTH_UNAUTHENTICATED')
  })
})
