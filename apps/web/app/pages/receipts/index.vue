<script setup lang="ts">
import {
  formatMoney,
  RECEIPT_STATUS,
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
const sortItems = [
  { label: t('receipt.list.sorting.newest'), value: 'purchasedAt:desc' },
  { label: t('receipt.list.sorting.oldest'), value: 'purchasedAt:asc' },
  { label: t('receipt.list.sorting.expensive'), value: 'totalMinor:desc' },
  { label: t('receipt.list.sorting.cheapest'), value: 'totalMinor:asc' },
  { label: t('receipt.list.sorting.added'), value: 'createdAt:desc' },
]

function setFilter(key: FilterKey, value: string) {
  void router.push({ query: { ...route.query, [key]: value || undefined } })
}

function updateFilters(patch: Partial<Record<FilterKey, string>>) {
  const query = { ...route.query, ...patch }
  for (const key of FILTER_KEYS) if (!query[key]) delete query[key]
  void router.push({ query })
}

function setSorting(value: string) {
  const [sort, order] = value.split(':')
  updateFilters({ sort, order })
}

const periodKeys = ['all', 'month', 'prev_month', 'threeMonths', 'custom'] as const
type Period = (typeof periodKeys)[number]

function isoDate(year: number, month: number, day: number) {
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10)
}

function getPeriods() {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  const d = now.getDate()
  return {
    all: { from: '', to: '' },
    month: { from: isoDate(y, m, 1), to: isoDate(y, m + 1, 0) },
    prev_month: { from: isoDate(y, m - 1, 1), to: isoDate(y, m, 0) },
    threeMonths: {
      from: isoDate(y, m - 3, Math.min(d, new Date(Date.UTC(y, m - 2, 0)).getUTCDate())),
      to: isoDate(y, m, d),
    },
  }
}

const filtersOpen = ref(false)

function detectPeriod({ from, to }: Pick<ReceiptListQueryInput, 'from' | 'to'>): Period {
  if (!from && !to) return 'all'
  const periods = getPeriods()
  return (
    (['month', 'prev_month', 'threeMonths'] as const).find(
      (key) => periods[key].from === from && periods[key].to === to,
    ) ?? 'custom'
  )
}

const draft = ref<Pick<ReceiptListQueryInput, 'from' | 'to' | 'status'>>({})
const period = ref<Period>('all')

watch(filtersOpen, (open) => {
  if (!open) return
  draft.value = { from: filters.value.from, to: filters.value.to, status: filters.value.status }
  period.value = detectPeriod(filters.value)
  dateError.value = false
})

function selectPeriod(value: Period) {
  period.value = value
  dateError.value = false
  if (value !== 'custom') Object.assign(draft.value, getPeriods()[value])
}

function onDateChange(key: 'from' | 'to', event: Event) {
  const input = event.target as HTMLInputElement
  const next = { ...draft.value, [key]: input.value || undefined }
  dateError.value = Boolean(next.from && next.to && next.from > next.to)
  if (dateError.value) {
    input.value = draft.value[key] ?? ''
    return
  }
  draft.value = next
}

function resetDraft() {
  draft.value = {}
  period.value = 'all'
  dateError.value = false
}

function applyFilters() {
  updateFilters({ from: '', to: '', status: '', ...draft.value })
  filtersOpen.value = false
}

const dayMonth = (value: string) => `${value.slice(8, 10)}.${value.slice(5, 7)}`

const chips = computed(() => {
  const { from = '', to = '', status } = filters.value
  const activePeriod = detectPeriod(filters.value)
  const custom =
    from && to
      ? `${dayMonth(from)}–${dayMonth(to)}`
      : from
        ? `${t('analytics.range.from')} ${dayMonth(from)}`
        : `${t('analytics.range.to')} ${dayMonth(to)}`
  const periodLabel = activePeriod === 'custom' ? custom : t(`receipt.list.period.${activePeriod}`)
  const result: { key: string; label: string; patch: Partial<Record<FilterKey, string>> }[] = []
  if (activePeriod !== 'all')
    result.push({ key: 'period', label: periodLabel, patch: { from: '', to: '' } })
  if (status)
    result.push({ key: 'status', label: t(`receipt.status.${status}`), patch: { status: '' } })
  return result
})

const isDesktop = ref(import.meta.client && window.matchMedia('(min-width: 640px)').matches)

const FilterContainer = computed(() => resolveComponent(isDesktop.value ? 'UPopover' : 'UDrawer'))
const containerProps = computed(() =>
  isDesktop.value
    ? { content: { align: 'end', 'aria-label': t('receipt.list.filters') } }
    : { title: t('receipt.list.filters') },
)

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
  const media = window.matchMedia('(min-width: 640px)')
  const update = () => {
    isDesktop.value = media.matches
    filtersOpen.value = false
  }
  media.addEventListener('change', update)
  onBeforeUnmount(() => media.removeEventListener('change', update))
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
      <div class="flex items-center gap-1 sm:gap-2">
        <UInput
          v-model="search"
          type="search"
          icon="i-lucide-search"
          class="min-w-0 flex-1"
          :ui="{ base: 'max-sm:ps-7 max-sm:pe-1.5', leading: 'max-sm:ps-2' }"
          :placeholder="t(isDesktop ? 'receipt.list.search' : 'receipt.list.searchShort')"
          :aria-label="t('receipt.list.search')"
        />
        <component :is="FilterContainer" v-model:open="filtersOpen" v-bind="containerProps">
          <UButton
            color="neutral"
            variant="outline"
            icon="i-lucide-sliders-horizontal"
            class="shrink-0 max-sm:gap-1 max-sm:px-2"
            :ui="{ leadingIcon: 'max-sm:size-4' }"
          >
            <span class="max-[359px]:sr-only">{{ t('receipt.list.filters') }}</span>
            <UBadge v-if="chips.length" color="primary" size="sm" class="rounded-full">
              {{ chips.length }}
            </UBadge>
          </UButton>

          <template #content>
            <div class="w-full space-y-4 p-4 sm:w-96 sm:max-w-[calc(100vw-2rem)]">
              <fieldset class="min-w-0 space-y-2">
                <legend class="mb-2 text-sm font-medium">{{ t('analytics.range.label') }}</legend>
                <div class="flex flex-wrap gap-2">
                  <UButton
                    v-for="key in periodKeys"
                    :key="key"
                    :label="t(`receipt.list.period.${key}`)"
                    size="sm"
                    :color="period === key ? 'primary' : 'neutral'"
                    :variant="period === key ? 'subtle' : 'soft'"
                    :aria-pressed="period === key"
                    @click="selectPeriod(key)"
                  />
                </div>
                <div
                  v-if="period === 'custom'"
                  class="grid grid-cols-2 gap-2 pt-1 max-[359px]:grid-cols-1"
                >
                  <UFormField
                    v-for="key in ['from', 'to'] as const"
                    :key="key"
                    :label="t(`receipt.list.${key}`)"
                    size="sm"
                    class="min-w-0"
                  >
                    <UInput
                      :model-value="draft[key] ?? ''"
                      type="date"
                      class="w-full tabular"
                      :min="key === 'to' ? draft.from : undefined"
                      :max="key === 'from' ? draft.to : undefined"
                      @change="onDateChange(key, $event)"
                    />
                  </UFormField>
                </div>
                <p v-if="dateError" class="text-sm text-(--ui-error)">
                  {{ t('analytics.range.order') }}
                </p>
              </fieldset>

              <URadioGroup
                :model-value="draft.status ?? 'all'"
                :items="statusItems"
                :legend="t('receipt.list.status')"
                orientation="horizontal"
                :ui="{ fieldset: 'flex flex-wrap gap-x-4 gap-y-2' }"
                @update:model-value="
                  draft.status =
                    $event === 'all' ? undefined : ($event as ReceiptListQuery['status'])
                "
              />

              <div class="flex justify-between gap-2">
                <UButton
                  variant="soft"
                  color="neutral"
                  :label="t('receipt.list.reset')"
                  @click="resetDraft"
                />
                <UButton :label="t('receipt.list.show')" @click="applyFilters" />
              </div>
            </div>
          </template>
        </component>

        <USelect
          :model-value="`${filters.sort ?? 'purchasedAt'}:${filters.order ?? 'desc'}`"
          :items="sortItems"
          value-key="value"
          icon="i-lucide-arrow-up-down"
          color="neutral"
          class="shrink-0"
          :ui="{
            base: 'max-sm:w-9 max-sm:justify-center max-sm:px-2',
            value: 'max-sm:sr-only',
            leading: 'max-sm:static',
            trailing: 'max-sm:hidden',
            content: 'w-52',
          }"
          :content="{ align: 'end' }"
          :aria-label="t('receipt.list.sort')"
          @update:model-value="setSorting($event)"
        />
      </div>

      <div v-if="chips.length" class="flex flex-wrap items-center gap-2">
        <UBadge
          v-for="chip in chips"
          :key="chip.key"
          color="primary"
          variant="soft"
          class="max-w-full rounded-full"
        >
          <span class="truncate">{{ chip.label }}</span>
          <button
            type="button"
            :aria-label="t('receipt.list.removeFilter', { filter: chip.label })"
            @click="updateFilters(chip.patch)"
          >
            ×
          </button>
        </UBadge>
        <a href="/receipts" class="text-sm text-(--ui-text-muted) underline" @click.prevent="reset">
          {{ t('receipt.list.resetAll') }}
        </a>
      </div>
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
