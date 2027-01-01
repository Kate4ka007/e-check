import { describe, expect, it, vi } from 'vitest'
import type { NextFunction, Request, Response } from 'express'
import { RequestIdMiddleware } from './request-id.middleware'
import { getRequestId } from './request-context'

function run(incoming: string | undefined) {
  const req = { header: () => incoming } as unknown as Request
  const res = { setHeader: vi.fn() } as unknown as Response
  let seenInContext: string | undefined
  const next = vi.fn(() => {
    seenInContext = getRequestId()
  }) as unknown as NextFunction
  new RequestIdMiddleware().use(req, res, next)
  return { req, res, next, seenInContext }
}

describe('RequestIdMiddleware', () => {
  it('reuses the incoming request id', () => {
    const { req, res, next, seenInContext } = run('req-123')
    expect(req.requestId).toBe('req-123')
    expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-123')
    expect(seenInContext).toBe('req-123')
    expect(next).toHaveBeenCalledOnce()
  })

  it('generates a uuid when the header is missing or empty', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    expect(run(undefined).req.requestId).toMatch(uuid)
    expect(run('').req.requestId).toMatch(uuid)
  })
})
