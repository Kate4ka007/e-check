import type { ReceiptDetail } from '@receipt-tracker/contracts'

/**
 * Чеки пользователя из API. Фикстуры spike больше не используются в UI.
 */
export function useReceiptList() {
  const api = useApi()

  const first = useAsyncData('receipts', () => api.getReceiptList(), {
    immediate: false,
  })

  const next = useAsyncData(
    'receipts-next',
    () => api.getReceiptList({ cursor: first.data.value!.nextCursor! }),
    { immediate: false, dedupe: 'defer' },
  )

  async function refresh() {
    next.clear()
    await first.refresh()
  }

  async function loadMore() {
    const current = first.data.value
    if (
      !current?.hasMore ||
      !current.nextCursor ||
      first.status.value !== 'success' ||
      next.status.value === 'pending'
    ) {
      return
    }

    await next.execute()

    if (next.status.value === 'success' && next.data.value && first.data.value === current) {
      const page = next.data.value
      const items = new Map(current.items.map((item) => [item.id, item]))
      for (const item of page.items) items.set(item.id, item)
      first.data.value = { ...page, items: [...items.values()] }
    }
  }

  return {
    data: computed(() => first.data.value?.items ?? []),
    status: first.status,
    refresh,
    loadMore,
    hasMore: computed(() => first.data.value?.hasMore ?? false),
    loadingMore: computed(() => next.status.value === 'pending'),
    loadMoreError: next.error,
  }
}

export function useReceipt(id: MaybeRefOrGetter<string>) {
  const api = useApi()

  return useAsyncData(
    () => `receipt:${toValue(id)}`,
    () => api.getReceipt(toValue(id)),
    { watch: [() => toValue(id)] },
  )
}

export type { ReceiptDetail as LoadedReceipt }
