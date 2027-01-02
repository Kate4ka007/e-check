<script setup lang="ts">
import {
  formatMoney,
  RECEIPT_STATUS,
  ReceiptListQuerySchema,
  type ReceiptListQuery,
  type ReceiptListQueryInput,
} from '@receipt-tracker/contracts'

const FILTER_KEYS = ['search', 'from', 'to', 'status', 'sort', 'order'] as const
type FilterKey = (typeof FILTER_KEYS)[number]

const { t } = useT()
const route = useRoute()
const router = useRouter()

const filters = computed(() => {
  const result: Pick<ReceiptListQueryInput, FilterKey> = {}
  for (const key of FILTER_KEYS) {
    const value = route.query[key]
    if (typeof value === 'string' && value) Object.assign(result, { [key]: value })
  }
  return result
})
const hasFilters = computed(() =>
  Boolean(filters.value.search || filters.value.from || filters.value.to || filters.value.status),
)
const search = ref(filters.value.search ?? '')
const dateError = ref(false)
let searchTimer: ReturnType<typeof setTimeout> | undefined

const statusItems = computed(() => [
  { label: t('receipt.list.allStatuses'), value: 'all' },
  ...RECEIPT_STATUS.map((value) => ({ label: t(`receipt.status.${value}`), value })),
])
const sortItems = computed(() =>
  ReceiptListQuerySchema.shape.sort.unwrap().options.map((value) => ({
    label: t(`receipt.list.sort.${value}`),
    value,
  })),
)
const orderItems = computed(() =>
  ReceiptListQuerySchema.shape.order.unwrap().options.map((value: ReceiptListQuery['order']) => ({
    label: t(`receipt.list.order.${value}`),
    value,
  })),
)

function setFilter(key: FilterKey, value: string) {
  void router.push({ query: { ...route.query, [key]: value || undefined } })
}

function onDateChange(key: 'from' | 'to', event: Event) {
  const input = event.target as HTMLInputElement
  const next = { ...filters.value, [key]: input.value || undefined }
  dateError.value = Boolean(next.from && next.to && next.from > next.to)
  if (dateError.value) {
    input.value = filters.value[key] ?? ''
    return
  }
  setFilter(key, input.value)
}

function reset() {
  clearTimeout(searchTimer)
  search.value = ''
  dateError.value = false
  const query = { ...route.query }
  for (const key of FILTER_KEYS) delete query[key]
  void router.push({ query })
}

watch(search, (value) => {
  clearTimeout(searchTimer)
  if (value === (filters.value.search ?? '')) return
  searchTimer = setTimeout(() => setFilter('search', value), 300)
})

watch(
  () => filters.value.search,
  (value) => {
    clearTimeout(searchTimer)
    search.value = value ?? ''
  },
)

onBeforeUnmount(() => clearTimeout(searchTimer))

const {
  data: receipts,
  status,
  refresh,
  loadMore,
  hasMore,
  loadingMore,
  loadMoreError,
} = useReceiptList(filters)
const sentinel = useTemplateRef<HTMLDivElement>('sentinel')

onMounted(() => {
  void refresh()
})

watch(
  [sentinel, receipts],
  ([element], _previous, onCleanup) => {
    if (!element) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore()
      },
      { rootMargin: '200px' },
    )
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  },
  { flush: 'post' },
)
</script>

<template>
  <div class="mx-auto w-full max-w-3xl px-4 py-6">
    <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-lg font-semibold text-(--ui-text-highlighted) sm:text-xl">
        {{ t('nav.receipts') }}
      </h1>
      <UButton to="/receipts/new" color="primary" size="sm" icon="i-lucide-plus">
        {{ t('upload.title') }}
      </UButton>
    </div>

    <div class="mb-4 space-y-3">
      <div class="flex gap-2">
        <UInput
          v-model="search"
          type="search"
          class="min-w-0 flex-1"
          :placeholder="t('receipt.list.search')"
          :aria-label="t('receipt.list.search')"
        />
        <UButton color="neutral" variant="soft" @click="reset">
          {{ t('receipt.list.reset') }}
        </UButton>
      </div>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <UFormField :label="t('receipt.list.from')" size="sm" class="min-w-0">
          <UInput
            :model-value="filters.from ?? ''"
            type="date"
            class="w-full tabular"
            :max="filters.to"
            @change="onDateChange('from', $event)"
          />
        </UFormField>
        <UFormField :label="t('receipt.list.to')" size="sm" class="min-w-0">
          <UInput
            :model-value="filters.to ?? ''"
            type="date"
            class="w-full tabular"
            :min="filters.from"
            @change="onDateChange('to', $event)"
          />
        </UFormField>
        <UFormField :label="t('receipt.list.status')" size="sm" class="min-w-0">
          <USelect
            :model-value="filters.status ?? 'all'"
            :items="statusItems"
            value-key="value"
            class="w-full"
            @update:model-value="setFilter('status', $event === 'all' ? '' : $event)"
          />
        </UFormField>
        <UFormField :label="t('receipt.list.sort')" size="sm" class="min-w-0">
          <USelect
            :model-value="filters.sort ?? 'purchasedAt'"
            :items="sortItems"
            value-key="value"
            class="w-full"
            @update:model-value="setFilter('sort', $event)"
          />
        </UFormField>
        <UFormField :label="t('receipt.list.order')" size="sm" class="min-w-0">
          <USelect
            :model-value="filters.order ?? 'desc'"
            :items="orderItems"
            value-key="value"
            class="w-full"
            @update:model-value="setFilter('order', $event)"
          />
        </UFormField>
      </div>
      <p v-if="dateError" class="text-sm text-(--ui-error)">
        {{ t('analytics.range.order') }}
      </p>
    </div>

    <div v-if="status === 'pending' || status === 'idle'" class="py-16 text-center" role="status">
      <UIcon name="i-lucide-loader-circle" class="size-6 animate-spin text-(--ui-text-muted)" />
    </div>

    <div
      v-else-if="status === 'error'"
      role="alert"
      class="rounded-lg border border-(--ui-border) px-6 py-10 text-center"
    >
      <p class="text-sm text-(--ui-text-muted)">{{ t('receipt.list.loadError') }}</p>
      <UButton class="mt-4" color="neutral" variant="soft" @click="refresh()">
        {{ t('receipt.list.retry') }}
      </UButton>
    </div>

    <div
      v-else-if="!receipts.length && hasFilters"
      class="rounded-lg border border-dashed border-(--ui-border) px-6 py-16 text-center"
    >
      <p class="text-sm font-medium text-(--ui-text-highlighted)">
        {{ t('receipt.list.noResults') }}
      </p>
      <UButton class="mt-4" color="neutral" variant="soft" @click="reset">
        {{ t('receipt.list.reset') }}
      </UButton>
    </div>

    <div
      v-else-if="!receipts.length"
      class="rounded-lg border border-dashed border-(--ui-border) px-6 py-16 text-center"
    >
      <UIcon name="i-lucide-receipt" class="mx-auto mb-3 size-10 text-(--ui-text-dimmed)" />
      <p class="text-sm font-medium text-(--ui-text-highlighted)">
        {{ t('receipt.list.emptyTitle') }}
      </p>
      <p class="mt-1 text-sm text-(--ui-text-muted)">
        {{ t('receipt.list.emptyDescription') }}
      </p>
      <UButton class="mt-4" to="/receipts/new" color="primary" icon="i-lucide-camera">
        {{ t('upload.action') }}
      </UButton>
      <UButton
        class="mt-2"
        to="/receipts/new"
        color="neutral"
        variant="soft"
        icon="i-lucide-pencil-line"
      >
        {{ t('upload.createWithoutPhoto') }}
      </UButton>
    </div>

    <ul v-else class="space-y-2">
      <li v-for="receipt in receipts" :key="receipt.id">
        <NuxtLink
          :to="`/receipts/${receipt.id}`"
          class="flex flex-col gap-2 rounded-lg border border-(--ui-border) p-3 transition hover:border-(--ui-border-accented) hover:bg-(--ui-bg-elevated) sm:flex-row sm:items-center sm:gap-3"
        >
          <img
            v-if="receipt.thumbnailUrl"
            :src="receipt.thumbnailUrl"
            alt=""
            class="h-24 w-full rounded border border-(--ui-border) object-cover object-top sm:h-14 sm:w-11 sm:shrink-0"
          />

          <div class="min-w-0 flex-1 space-y-0.5">
            <p class="truncate text-sm font-medium text-(--ui-text-highlighted)">
              {{ receipt.merchant?.name ?? t('common.notSet') }}
            </p>
            <p class="tabular text-xs text-(--ui-text-muted)">
              {{ receipt.purchasedAt ?? t('common.notSet') }}
              <span class="mx-1 text-(--ui-text-dimmed)">·</span>
              {{ receipt.itemCount }} {{ t('receipt.items.title').toLowerCase() }}
            </p>
          </div>

          <div class="flex items-center justify-between gap-2 sm:block sm:shrink-0 sm:text-right">
            <p class="tabular text-sm font-semibold text-(--ui-text-highlighted)">
              {{ formatMoney(receipt.totalMinor, receipt.currency) }}
            </p>
            <UBadge
              v-if="
                receipt.processingStatus !== 'COMPLETED' && receipt.processingStatus !== 'SKIPPED'
              "
              :label="t(`processing.${receipt.processingStatus}`)"
              color="neutral"
              variant="soft"
              size="xs"
              class="mt-1"
            />
          </div>
        </NuxtLink>
      </li>
    </ul>

    <div
      v-if="status === 'success' && hasMore && loadMoreError && !loadingMore"
      role="alert"
      class="mt-4 rounded-lg border border-(--ui-border) px-6 py-6 text-center"
    >
      <p class="text-sm text-(--ui-text-muted)">{{ t('receipt.list.loadError') }}</p>
      <UButton class="mt-3" color="neutral" variant="soft" @click="loadMore()">
        {{ t('receipt.list.retry') }}
      </UButton>
    </div>

    <div
      v-else-if="status === 'success' && hasMore"
      ref="sentinel"
      role="status"
      class="min-h-4 py-4 text-center text-sm text-(--ui-text-muted)"
    >
      <div v-if="loadingMore" class="flex items-center justify-center gap-2">
        <UIcon name="i-lucide-loader-circle" class="size-5 animate-spin" />
        {{ t('receipt.list.loadingMore') }}
      </div>
    </div>
  </div>
</template>
