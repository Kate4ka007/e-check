import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '~/stores/auth'

const profile = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'user@example.com',
  displayName: null,
  timezone: 'Europe/Minsk',
  baseCurrency: 'BYN',
  locale: 'ru',
  emailVerified: true,
}

function jsonResponse(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

let refreshResult: () => Response
let expired: boolean
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
const navigations: string[] = []
let removeHook: (() => void) | undefined

function refreshCalls() {
  return fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh')).length
}

beforeEach(async () => {
  expired = false
  refreshResult = () => jsonResponse(401, { code: 'AUTH_SESSION_EXPIRED', message: 'expired' })
  fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input)
    if (url.endsWith('/auth/login') || url.endsWith('/auth/me')) return jsonResponse(200, profile)
    if (url.endsWith('/auth/refresh')) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      const response = refreshResult()
      if (response.ok) expired = false
      return response
    }
    if (expired) return jsonResponse(401, { code: 'AUTH_SESSION_EXPIRED', message: 'expired' })
    return jsonResponse(200, { items: [], nextCursor: null, hasMore: false })
  })
  vi.stubGlobal('fetch', fetchMock)

  const auth = useAuthStore()
  await auth.login('user@example.com', 'secret')
  await useRouter().push('/receipts')
  navigations.length = 0
  removeHook = useRouter().beforeEach((to) => {
    if (to.path === '/login') navigations.push(to.fullPath)
  })
  await useRouter().push('/analytics?period=week')
})

afterEach(async () => {
  removeHook?.()
  const auth = useAuthStore()
  auth.user = null
  auth.status = 'guest'
  await useRouter().push('/login')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('session refresh', () => {
  it('logs out and redirects once when parallel requests find an expired session', async () => {
    const auth = useAuthStore()
    const api = useApi()
    expired = true

    const results = await Promise.allSettled([
      api.getReceiptList(),
      api.analyticsOverview(),
      api.listBudgetAlerts(),
    ])
    await vi.waitFor(() => {
      expect(useRouter().currentRoute.value.path).toBe('/login')
    })

    expect(results.every((result) => result.status === 'rejected')).toBe(true)
    expect(refreshCalls()).toBe(1)
    expect(auth.user).toBeNull()
    expect(auth.status).toBe('guest')
    expect(useRouter().currentRoute.value.query.redirect).toBe('/analytics?period=week')

    await expect(api.getReceiptList()).rejects.toMatchObject({ status: 401 })
    expect(navigations).toHaveLength(1)
    expect(useRouter().currentRoute.value.query.redirect).toBe('/analytics?period=week')
  })

  it('does not redirect on the login page', async () => {
    const auth = useAuthStore()
    expired = true
    await expect(useApi().getReceiptList()).rejects.toMatchObject({ status: 401 })
    await vi.waitFor(() => {
      expect(useRouter().currentRoute.value.path).toBe('/login')
    })

    await auth.login('user@example.com', 'secret')
    const loginUrl = useRouter().currentRoute.value.fullPath
    await expect(useApi().getReceiptList()).rejects.toMatchObject({ status: 401 })

    expect(auth.user).toBeNull()
    expect(useRouter().currentRoute.value.fullPath).toBe(loginUrl)
    expect(navigations).toHaveLength(1)
  })

  it('retries the original request after a successful refresh without logging out', async () => {
    const auth = useAuthStore()
    expired = true
    refreshResult = () => jsonResponse(200, profile)

    await expect(useApi().getReceiptList()).resolves.toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    })

    expect(refreshCalls()).toBe(1)
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/receipts'))).toHaveLength(
      2,
    )
    expect(auth.isAuthenticated).toBe(true)
    expect(useRouter().currentRoute.value.fullPath).toBe('/analytics?period=week')
    expect(navigations).toHaveLength(0)
  })

  it.each([500, 503])('keeps the user logged in when refresh returns %i', async (status) => {
    expired = true
    refreshResult = () => jsonResponse(status)

    await expect(useApi().getReceiptList()).rejects.toMatchObject({ status: 401 })

    expect(useAuthStore().isAuthenticated).toBe(true)
    expect(useRouter().currentRoute.value.fullPath).toBe('/analytics?period=week')
    expect(navigations).toHaveLength(0)
  })

  it('keeps the user logged in when refresh fails with a network error', async () => {
    expired = true
    refreshResult = () => {
      throw new TypeError('Failed to fetch')
    }

    await expect(useApi().getReceiptList()).rejects.toThrow('Failed to fetch')

    expect(useAuthStore().isAuthenticated).toBe(true)
    expect(useRouter().currentRoute.value.fullPath).toBe('/analytics?period=week')
    expect(navigations).toHaveLength(0)
  })

  it('does not repeat refresh when the retried request is also unauthorized', async () => {
    expired = true
    refreshResult = () => jsonResponse(200, profile)
    const original = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input, init) => {
      const response = await original(input, init)
      if (String(input).endsWith('/auth/refresh')) expired = true
      return response
    })

    await expect(useApi().getReceiptList()).rejects.toMatchObject({ status: 401 })

    expect(refreshCalls()).toBe(1)
    expect(navigations).toHaveLength(0)
  })
})
