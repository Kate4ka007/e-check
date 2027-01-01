import type { INestApplication } from '@nestjs/common'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createTestApp } from '../test/create-test-app'

describe('health and request metadata integration', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('returns ok from /api/v1/health without authentication', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health').expect(200)
    expect(response.body).toEqual({ status: 'ok' })
  })

  it('sets and echoes X-Request-Id header', async () => {
    const generated = await request(app.getHttpServer()).get('/api/v1/health').expect(200)
    expect(generated.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )

    const echoed = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('X-Request-Id', 'custom-req-42')
      .expect(200)
    expect(echoed.headers['x-request-id']).toBe('custom-req-42')
  })

  it('returns NOT_FOUND with requestId for unknown routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/does-not-exist')
      .set('X-Request-Id', 'req-missing-1')
      .expect(404)

    expect(response.body).toMatchObject({
      code: 'NOT_FOUND',
      requestId: 'req-missing-1',
    })
  })
})
