import type { ReceiptDetail, ReceiptListQueryInput } from '@receipt-tracker/contracts'

/**
 * Чеки пользователя из API. Фикстуры spike больше не используются в UI.
 */
export function useReceiptList(query: MaybeRefOrGetter<ReceiptListQueryInput>) {
  const api = useApi()

  const first = useAsyncData('receipts', () => api.getReceiptList(toValue(query)), {
    immediate: false,
  })

  const next = useAsyncData(
    'receipts-next',
    () =>
      api.getReceiptList({
        ...toValue(query),
        cursor: first.data.value!.nextCursor!,
      }),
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

  watch(
    () => JSON.stringify(toValue(query)),
    () => {
      void refresh()
    },
    { flush: 'sync' },
  )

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
