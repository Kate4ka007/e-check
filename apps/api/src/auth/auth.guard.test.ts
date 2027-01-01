import { describe, expect, it, vi } from 'vitest'
import type { ExecutionContext } from '@nestjs/common'
import { getUserId, runWithRequestContext } from '../common/request-context'
import { AuthGuard } from './auth.guard'
import type { SessionService } from './session.service'

function context(cookies: Record<string, string> | undefined) {
  const request = { cookies } as Record<string, unknown>
  const ctx = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext
  return { ctx, request }
}

describe('AuthGuard', () => {
  it('rejects a request without an access cookie', () => {
    const guard = new AuthGuard({ verifyAccessToken: vi.fn() } as unknown as SessionService)
    expect(() => guard.canActivate(context({}).ctx)).toThrow(
      expect.objectContaining({ code: 'AUTH_UNAUTHENTICATED', status: 401 }),
    )
    expect(() => guard.canActivate(context(undefined).ctx)).toThrow(
      expect.objectContaining({ code: 'AUTH_UNAUTHENTICATED' }),
    )
  })

  it('sets the user on the request and in the request context', () => {
    const sessions = { verifyAccessToken: vi.fn(() => ({ userId: 'user-1', email: 'a@b.cc' })) }
    const guard = new AuthGuard(sessions as unknown as SessionService)
    const { ctx, request } = context({ access_token: 'token' })

    runWithRequestContext({ requestId: 'req-1' }, () => {
      expect(guard.canActivate(ctx)).toBe(true)
      expect(getUserId()).toBe('user-1')
    })
    expect(request.userId).toBe('user-1')
    expect(sessions.verifyAccessToken).toHaveBeenCalledWith('token')
  })

  it('reports an invalid token as an expired session', () => {
    const sessions = {
      verifyAccessToken: vi.fn(() => {
        throw new Error('jwt expired')
      }),
    }
    const guard = new AuthGuard(sessions as unknown as SessionService)
    expect(() => guard.canActivate(context({ access_token: 'bad' }).ctx)).toThrow(
      expect.objectContaining({ code: 'AUTH_SESSION_EXPIRED', status: 401 }),
    )
  })
})
