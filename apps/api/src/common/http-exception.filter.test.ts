import { describe, expect, it, vi } from 'vitest'
import {
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common'
import type { ArgumentsHost } from '@nestjs/common'
import { ApiError } from '@receipt-tracker/contracts'
import { ZodValidationException } from 'nestjs-zod'
import { z } from 'zod'
import { HttpExceptionFilter, throwApiError } from './http-exception.filter'
import { runWithRequestContext } from './request-context'

function run(exception: unknown) {
  const response = { status: vi.fn(), json: vi.fn() }
  response.status.mockReturnValue(response)
  const host = {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost
  new HttpExceptionFilter().catch(exception, host)
  return { status: response.status.mock.calls[0]?.[0], body: response.json.mock.calls[0]?.[0] }
}

describe('HttpExceptionFilter', () => {
  it('serializes ApiError with its status, details and request id', () => {
    const result = runWithRequestContext({ requestId: 'req-1' }, () =>
      run(
        new ApiError('AUTH_EMAIL_TAKEN', 'Email is already registered', 409, { email: ['taken'] }),
      ),
    )
    expect(result.status).toBe(409)
    expect(result.body).toEqual({
      code: 'AUTH_EMAIL_TAKEN',
      message: 'Email is already registered',
      details: { email: ['taken'] },
      requestId: 'req-1',
    })
  })

  it('groups zod issues by path as validation errors', () => {
    const parsed = z.object({ email: z.email(), nested: z.object({ n: z.number() }) }).safeParse({
      email: 'bad',
      nested: { n: 'x' },
    })
    const result = run(new ZodValidationException(parsed.error!))
    expect(result.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY)
    expect(result.body.code).toBe('VALIDATION_FAILED')
    expect(Object.keys(result.body.details).sort()).toEqual(['email', 'nested.n'])
    expect(result.body.requestId).toBe('unknown')
  })

  it('maps payload too large exception to RECEIPT_FILE_TOO_LARGE', () => {
    const result = run(new PayloadTooLargeException('File too large'))
    expect(result.status).toBe(413)
    expect(result.body).toMatchObject({ code: 'RECEIPT_FILE_TOO_LARGE', message: 'File too large' })
  })

  it('maps a Nest not found exception to NOT_FOUND', () => {
    const result = run(new NotFoundException('Receipt not found'))
    expect(result.status).toBe(404)
    expect(result.body).toMatchObject({ code: 'NOT_FOUND', message: 'Receipt not found' })
  })

  it('maps other HTTP exceptions to INTERNAL_ERROR with their status', () => {
    const result = run(new HttpException('Nope', 403))
    expect(result.status).toBe(403)
    expect(result.body).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Nope' })
  })

  it('hides unexpected errors behind a generic 500', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const result = run(new Error('database password leaked'))
    expect(result.status).toBe(500)
    expect(result.body).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Internal server error' })
    vi.restoreAllMocks()
  })
})

describe('throwApiError', () => {
  it('throws an ApiError with the given fields', () => {
    expect(() => throwApiError('NOT_FOUND', 'Missing', 404)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND', message: 'Missing', status: 404 }),
    )
  })
})
