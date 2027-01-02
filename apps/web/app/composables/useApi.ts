import {
  AdvancedBudgetListSchema,
  AdvancedBudgetSchema,
  AnalyticsByCategorySchema,
  AnalyticsByMerchantSchema,
  AnalyticsOverviewSchema,
  AnalyticsSummarySchema,
  AnalyticsTimelineSchema,
  BudgetAlertListSchema,
  BudgetSettingsSchema,
  KnownStoreListSchema,
  ReceiptConfirmResponseSchema,
  ReceiptDetailSchema,
  ReceiptListResponseSchema,
  ReceiptProcessingResponseSchema,
  UserProfileSchema,
  type AdvancedBudget,
  type AdvancedBudgetInput,
  type AdvancedBudgetList,
  type AnalyticsByCategory,
  type AnalyticsByMerchant,
  type AnalyticsOverview,
  type AnalyticsSummary,
  type AnalyticsTimeline,
  type BudgetAlertDismiss,
  type BudgetAlertList,
  type BudgetSettings,
  type KnownStoreList,
  type ReceiptConfirmResponse,
  type ReceiptDetail,
  type ReceiptListQueryInput,
  type ReceiptListResponse,
  type ReceiptPatch,
  type ReceiptProcessingResponse,
  type ReceiptReprocessResponse,
  type UserProfile,
} from '@receipt-tracker/contracts'
import { useAuthStore } from '~/stores/auth'
import { parseApiErrorBody } from '~/utils/apiErrors'

type ApiRequestOptions = RequestInit & {
  retryOnUnauthorized?: boolean
}

let refreshPromise: Promise<boolean> | null = null

async function refreshSession(
  apiBaseUrl: string,
  nuxtApp: ReturnType<typeof useNuxtApp>,
): Promise<boolean> {
  const response = await fetch(`${apiBaseUrl}/auth/refresh`, {
    method: 'POST',
    credentials: 'include',
  })
  if (response.status === 401) {
    nuxtApp.runWithContext(() => useAuthStore().expireSession())
  }
  return response.ok
}

export function useApi() {
  const config = useRuntimeConfig()
  const nuxtApp = useNuxtApp()
  const apiBaseUrl = config.public.apiBaseUrl as string

  async function request<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
    const { retryOnUnauthorized = true, ...init } = options
    const headers = new Headers(init.headers ?? {})
    const hasJsonBody = init.body !== undefined && init.body !== null && init.body !== ''

    if (hasJsonBody && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json')
    }

    const response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers,
    })

    if (response.status === 401 && retryOnUnauthorized && !path.startsWith('/auth/')) {
      refreshPromise ??= refreshSession(apiBaseUrl, nuxtApp).finally(() => {
        refreshPromise = null
      })

      const refreshed = await refreshPromise
      if (refreshed) {
        return request<T>(path, { ...options, retryOnUnauthorized: false })
      }
    }

    const requestId = response.headers.get('x-request-id') ?? undefined
    const payload = response.status === 204 ? null : await response.json().catch(() => null)

    if (!response.ok) {
      const errorBody = parseApiErrorBody(payload)
      throw {
        status: response.status,
        requestId: errorBody?.requestId ?? requestId,
        body: errorBody,
      }
    }

    return payload as T
  }

  return {
    apiBaseUrl,
    request,
    async login(email: string, password: string) {
      const profile = await request<unknown>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
        retryOnUnauthorized: false,
      })
      return UserProfileSchema.parse(profile)
    },
    async register(input: {
      email: string
      password: string
      timezone: string
      baseCurrency: string
    }) {
      const profile = await request<unknown>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(input),
        retryOnUnauthorized: false,
      })
      return UserProfileSchema.parse(profile)
    },
    async logout() {
      await request('/auth/logout', { method: 'POST', retryOnUnauthorized: false })
    },
    async me() {
      const profile = await request<unknown>('/auth/me', { retryOnUnauthorized: true })
      return UserProfileSchema.parse(profile)
    },
    async uploadReceipt(formData: FormData, idempotencyKey: string) {
      const response = await fetch(`${apiBaseUrl}/receipts/upload`, {
        method: 'POST',
        body: formData,
        credentials: 'include',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
      })

      const requestId = response.headers.get('x-request-id') ?? undefined
      const payload = await response.json().catch(() => null)

      if (!response.ok) {
        const errorBody = parseApiErrorBody(payload)
        throw {
          status: response.status,
          requestId: errorBody?.requestId ?? requestId,
          body: errorBody,
        } satisfies ApiClientError
      }

      nuxtApp.runWithContext(() => clearNuxtData(['receipts', 'receipts-next']))

      return payload as {
        receiptId: string
        processingStatus: string
        duplicate: boolean
      }
    },
    async getReceiptProcessing(receiptId: string): Promise<ReceiptProcessingResponse> {
      const payload = await request<unknown>(`/receipts/${receiptId}/processing`)
      return ReceiptProcessingResponseSchema.parse(payload)
    },
    async getReceipt(receiptId: string): Promise<ReceiptDetail> {
      const payload = await request<unknown>(`/receipts/${receiptId}`)
      return ReceiptDetailSchema.parse(payload)
    },
    async analyticsOverview(query = 'period=month&granularity=day'): Promise<AnalyticsOverview> {
      const payload = await request<unknown>(`/analytics/overview?${query}`)
      return AnalyticsOverviewSchema.parse(payload)
    },
    async analyticsSummary(query = 'period=month'): Promise<AnalyticsSummary> {
      const payload = await request<unknown>(`/analytics/summary?${query}`)
      return AnalyticsSummarySchema.parse(payload)
    },
    async analyticsByCategory(query = 'period=month'): Promise<AnalyticsByCategory> {
      const payload = await request<unknown>(`/analytics/by-category?${query}`)
      return AnalyticsByCategorySchema.parse(payload)
    },
    async analyticsByMerchant(query = 'period=month'): Promise<AnalyticsByMerchant> {
      const payload = await request<unknown>(`/analytics/by-merchant?${query}`)
      return AnalyticsByMerchantSchema.parse(payload)
    },
    async analyticsTimeline(query = 'period=month&granularity=day'): Promise<AnalyticsTimeline> {
      const payload = await request<unknown>(`/analytics/timeline?${query}`)
      return AnalyticsTimelineSchema.parse(payload)
    },
    async listAdvancedBudgets(range?: { from: string; to: string }): Promise<AdvancedBudgetList> {
      const query = range ? `?${new URLSearchParams(range).toString()}` : ''
      const payload = await request<unknown>(`/budgets/advanced${query}`)
      return AdvancedBudgetListSchema.parse(payload)
    },
    async listBudgetAlerts(): Promise<BudgetAlertList> {
      const payload = await request<unknown>('/budgets/advanced/alerts')
      return BudgetAlertListSchema.parse(payload)
    },
    async dismissBudgetAlert(input: BudgetAlertDismiss): Promise<void> {
      await request('/budgets/advanced/alerts/dismiss', {
        method: 'POST',
        body: JSON.stringify(input),
      })
    },
    async listKnownStores(): Promise<KnownStoreList> {
      const payload = await request<unknown>('/budgets/advanced/stores')
      return KnownStoreListSchema.parse(payload)
    },
    async saveAdvancedBudget(input: AdvancedBudgetInput, id?: string): Promise<AdvancedBudget> {
      const payload = await request<unknown>(id ? `/budgets/advanced/${id}` : '/budgets/advanced', {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify(input),
      })
      return AdvancedBudgetSchema.parse(payload)
    },
    async getBudgetSettings(): Promise<BudgetSettings> {
      const payload = await request<unknown>('/budgets/advanced/settings')
      return BudgetSettingsSchema.parse(payload)
    },
    async saveBudgetSettings(input: BudgetSettings): Promise<BudgetSettings> {
      const payload = await request<unknown>('/budgets/advanced/settings', {
        method: 'PUT',
        body: JSON.stringify(input),
      })
      return BudgetSettingsSchema.parse(payload)
    },
    async deleteAdvancedBudget(id: string): Promise<void> {
      await request(`/budgets/advanced/${id}`, { method: 'DELETE' })
    },
    async getReceiptList(query?: ReceiptListQueryInput): Promise<ReceiptListResponse> {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query ?? {})) {
        if (value !== undefined && value !== '') params.set(key, String(value))
      }
      const search = params.size ? `?${params.toString()}` : ''
      const payload = await request<unknown>(`/receipts${search}`)
      return ReceiptListResponseSchema.parse(payload)
    },
    async patchReceipt(receiptId: string, patch: ReceiptPatch): Promise<ReceiptDetail> {
      const payload = await request<unknown>(`/receipts/${receiptId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })
      return ReceiptDetailSchema.parse(payload)
    },
    async confirmReceipt(receiptId: string): Promise<ReceiptConfirmResponse> {
      // POST без тела ломает cookie/auth на некоторых прокси; confirm читает чек из БД по id.
      const payload = await request<unknown>(`/receipts/${receiptId}/confirm`, {
        method: 'POST',
        body: '{}',
      })
      const parsed = ReceiptConfirmResponseSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(`Invalid confirm response: ${parsed.error.message}`)
      }
      return parsed.data
    },
    async reprocessReceipt(receiptId: string): Promise<ReceiptReprocessResponse> {
      return request<ReceiptReprocessResponse>(`/receipts/${receiptId}/reprocess`, {
        method: 'POST',
        body: '{}',
      })
    },
  }
}

export type ApiClientError = {
  status: number
  requestId?: string
  body: ReturnType<typeof parseApiErrorBody>
}

export type { UserProfile }
