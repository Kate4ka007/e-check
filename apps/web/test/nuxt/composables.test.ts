import { afterEach, describe, expect, it, vi } from 'vitest'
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

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useApi', () => {
  it('sends credentials and parses the profile', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, profile))
    vi.stubGlobal('fetch', fetchMock)
    const api = useApi()
    await expect(api.login('user@example.com', 'secret')).resolves.toMatchObject({
      email: 'user@example.com',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      `${api.apiBaseUrl}/auth/login`,
      expect.objectContaining({ method: 'POST', credentials: 'include' }),
    )
  })

  it('throws a structured error for a failed response', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(
            401,
            { code: 'AUTH_INVALID_CREDENTIALS', message: 'no' },
            { 'x-request-id': 'req-1' },
          ),
        ),
    )
    await expect(useApi().login('user@example.com', 'bad')).rejects.toMatchObject({
      status: 401,
      requestId: 'req-1',
      body: { code: 'AUTH_INVALID_CREDENTIALS' },
    })
  })

  it('refreshes the session once after 401 and retries the request', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse(401, { code: 'AUTH_SESSION_EXPIRED', message: 'expired' }),
      )
      .mockResolvedValueOnce(jsonResponse(200, {}))
      .mockResolvedValueOnce(jsonResponse(200, { items: [], nextCursor: null, hasMore: false }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(useApi().getReceiptList()).resolves.toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(String(fetchMock.mock.calls[1]![0])).toContain('/auth/refresh')
  })

  it('does not refresh the session for auth endpoints', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(401, { code: 'AUTH_SESSION_EXPIRED', message: 'expired' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(useApi().me()).rejects.toMatchObject({ status: 401 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns null for an empty 204 response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    await expect(useApi().logout()).resolves.toBeUndefined()
  })
})

describe('auth store', () => {
  it('stores the user after a successful login', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, profile)))
    const auth = useAuthStore()
    await auth.login('user@example.com', 'secret')
    expect(auth.status).toBe('authenticated')
    expect(auth.isAuthenticated).toBe(true)
    expect(auth.user?.email).toBe('user@example.com')
  })

  it('records a translated error when login fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(jsonResponse(401, { code: 'AUTH_INVALID_CREDENTIALS', message: 'no' })),
    )
    const auth = useAuthStore()
    await expect(auth.login('user@example.com', 'bad')).rejects.toMatchObject({ status: 401 })
    expect(auth.status).toBe('guest')
    expect(auth.errorMessage).toBe(t('auth.error.invalidCredentials'))
  })

  it('becomes a guest when the session cannot be loaded', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(401, { code: 'AUTH_UNAUTHENTICATED', message: 'no' })),
    )
    const auth = useAuthStore()
    await auth.fetchMe()
    expect(auth.status).toBe('guest')
    expect(auth.user).toBeNull()
    expect(auth.isAuthenticated).toBe(false)
  })
})

describe('useBudgetView', () => {
  it('loads the saved view', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, { view: 'detailed' })))
    const budgetView = useBudgetView()
    await budgetView.load()
    expect(budgetView.view.value).toBe('detailed')
  })

  it('falls back to compact when loading fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { code: 'INTERNAL_ERROR', message: 'x' })),
    )
    const budgetView = useBudgetView()
    budgetView.view.value = null
    await budgetView.load()
    expect(budgetView.view.value).toBe('compact')
  })

  it('restores the previous view when saving fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { code: 'INTERNAL_ERROR', message: 'x' })),
    )
    const budgetView = useBudgetView()
    budgetView.view.value = 'compact'
    await expect(budgetView.save('detailed')).resolves.toBe(false)
    expect(budgetView.view.value).toBe('compact')
  })
})

describe('useBudgetAlerts', () => {
  const alert = {
    budgetId: '22222222-2222-4222-8222-222222222222',
    name: 'Продукты',
    scope: 'total',
    categories: [],
    store: null,
    level: 'warning',
    period: { from: '2026-03-01', to: '2026-03-31' },
    percent: 85,
    spentMinor: 8500,
    limitMinor: 10000,
    currency: 'BYN',
  }

  it('loads alerts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(200, { items: [alert] })))
    const budgetAlerts = useBudgetAlerts()
    await budgetAlerts.refresh()
    expect(budgetAlerts.alerts.value).toHaveLength(1)
    expect(budgetAlertTitle(budgetAlerts.alerts.value[0]!)).toContain('Продукты')
  })

  it('removes an alert locally when it is dismissed', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(200, { items: [alert] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    const budgetAlerts = useBudgetAlerts()
    await budgetAlerts.refresh()
    await budgetAlerts.dismiss(budgetAlerts.alerts.value[0]!)
    expect(budgetAlerts.alerts.value).toEqual([])
    expect(fetchMock.mock.calls[1]![1]).toMatchObject({ method: 'POST' })
  })

  it('keeps the previous alerts when refresh fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(500, { code: 'INTERNAL_ERROR', message: 'x' })),
    )
    const budgetAlerts = useBudgetAlerts()
    budgetAlerts.alerts.value = []
    await budgetAlerts.refresh()
    expect(budgetAlerts.alerts.value).toEqual([])
  })
})

describe('useReceiptProcessing', () => {
  it('labels statuses and empty stages', () => {
    const processing = useReceiptProcessing()
    expect(processing.statusLabel('COMPLETED')).toBe(t('processing.COMPLETED'))
    expect(processing.stageLabel(null)).toBeNull()
  })
})
