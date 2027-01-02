export function useAnalyticsOverview(query: MaybeRefOrGetter<string>) {
  const api = useApi()
  const auth = useAuthStore()

  return useAsyncData(
    () => `analytics-overview:${auth.user?.id ?? 'anonymous'}`,
    () => api.analyticsOverview(toValue(query)),
    { immediate: false },
  )
}

export function useAnalyticsByMerchant(query: MaybeRefOrGetter<string>) {
  const api = useApi()
  const auth = useAuthStore()

  return useAsyncData(
    () => `analytics-by-merchant:${auth.user?.id ?? 'anonymous'}`,
    () => api.analyticsByMerchant(toValue(query)),
    { immediate: false },
  )
}
