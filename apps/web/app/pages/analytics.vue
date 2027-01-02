<script setup lang="ts">
import {
  ANALYTICS_MAX_RANGE_DAYS,
  analyticsRangeDays,
  daysInMonth,
  formatMoney,
  prorateBudgetLimit,
  type AdvancedBudget,
  type AdvancedBudgetList,
  type AdvancedBudgetProgress,
  type AnalyticsGranularity,
} from '@receipt-tracker/contracts'
import {
  sampleBudgets,
  sampleMerchantAnalytics,
  sampleMonthAnalytics,
} from '~/fixtures/sampleAnalytics'

type Breakdown = 'categories' | 'merchants'
type Preset = 'week' | 'month' | 'prev_month' | 'year' | 'custom'
type Applied = { preset: Preset; from: string; to: string }

const PRESETS: Preset[] = ['week', 'month', 'prev_month', 'year', 'custom']
const DEFAULT_PRESET: Preset = 'month'
const BREAKDOWNS: Breakdown[] = ['categories', 'merchants']

const { t } = useT()
const api = useApi()
const route = useRoute()
const router = useRouter()

function queryValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function validRange(from: string, to: string) {
  const days = analyticsRangeDays(from, to)
  return days !== null && days >= 1 && days <= ANALYTICS_MAX_RANGE_DAYS
}

function initialApplied(): Applied {
  const from = queryValue(route.query.from)
  const to = queryValue(route.query.to)
  if (from && to && validRange(from, to)) return { preset: 'custom', from, to }
  const period = queryValue(route.query.period) as Preset
  if (PRESETS.includes(period) && period !== 'custom') return { preset: period, from: '', to: '' }
  return { preset: DEFAULT_PRESET, from: '', to: '' }
}

const breakdown = ref<Breakdown>(route.query.breakdown === 'merchants' ? 'merchants' : 'categories')

function selectBreakdown(value: Breakdown) {
  breakdown.value = value
  const query = { ...route.query }
  if (value === 'merchants') query.breakdown = 'merchants'
  else delete query.breakdown
  void router.replace({ query })
}

const applied = ref<Applied>(initialApplied())
const preset = ref<Preset>(applied.value.preset)
const customFrom = ref(applied.value.from)
const customTo = ref(applied.value.to)

const presetItems = computed(() =>
  PRESETS.map((value) => ({ label: t(`analytics.preset.${value}`), value })),
)

const customError = computed(() => {
  if (preset.value !== 'custom') return null
  if (!customFrom.value || !customTo.value) return t('analytics.range.required')
  const days = analyticsRangeDays(customFrom.value, customTo.value)
  if (days === null) return t('analytics.range.invalid')
  if (days < 1) return t('analytics.range.order')
  if (days > ANALYTICS_MAX_RANGE_DAYS) {
    return t('analytics.range.tooLong', { days: ANALYTICS_MAX_RANGE_DAYS })
  }
  return null
})

const granularity = computed<AnalyticsGranularity>(() => {
  const current = applied.value
  if (current.preset === 'year') return 'month'
  if (current.preset !== 'custom') return 'day'
  const days = analyticsRangeDays(current.from, current.to) ?? 0
  if (days <= 62) return 'day'
  if (days <= 190) return 'week'
  return 'month'
})

const apiQuery = computed(() => {
  const current = applied.value
  const params = new URLSearchParams(
    current.preset === 'custom'
      ? { from: current.from, to: current.to }
      : { period: current.preset },
  )
  params.set('granularity', granularity.value)
  return params.toString()
})

const { data, status, error, refresh } = useAnalyticsOverview(apiQuery)
const {
  data: merchants,
  status: merchantsStatus,
  error: merchantsError,
  refresh: refreshMerchants,
} = useAnalyticsByMerchant(apiQuery)

onMounted(() => {
  void refresh()
  void refreshMerchants()
})

watch(apiQuery, () => {
  void refresh()
  void refreshMerchants()
})

watch(preset, (value) => {
  if (value !== 'custom') {
    applied.value = { preset: value, from: '', to: '' }
    return
  }
  const period = data.value?.summary.period
  if (!customFrom.value && period) customFrom.value = period.from
  if (!customTo.value && period) customTo.value = period.to
})

watch([preset, customFrom, customTo], () => {
  if (preset.value !== 'custom' || customError.value) return
  applied.value = { preset: 'custom', from: customFrom.value, to: customTo.value }
})

watch(applied, (current) => {
  const query = { ...route.query }
  delete query.period
  delete query.from
  delete query.to
  if (current.preset === 'custom') {
    query.from = current.from
    query.to = current.to
  } else if (current.preset !== DEFAULT_PRESET) {
    query.period = current.preset
  }
  void router.replace({ query })
})

const sample = computed(() => {
  const overview = data.value
  if (!overview) return false
  return overview.summary.receiptCount === 0 && overview.summary.excludedCurrencies.length === 0
})

const view = computed(() => {
  const overview = data.value
  if (!overview) return null
  if (!sample.value) return overview
  return sampleMonthAnalytics(
    overview.summary.period,
    overview.summary.currency,
    overview.timeline.points.map((point) => point.date),
  )
})

const budgets = ref<AdvancedBudgetList | null>(null)
const budgetsError = ref(false)
const { view: budgetView, load: loadBudgetView } = useBudgetView()

onMounted(() => {
  void loadBudgetView()
})

async function loadBudgets() {
  const period = data.value?.summary.period
  if (!period || import.meta.server) return
  try {
    budgets.value = await api.listAdvancedBudgets(period)
    budgetsError.value = false
  } catch {
    budgetsError.value = true
  }
}

watch(
  () => data.value?.summary.period,
  () => {
    void loadBudgets()
  },
  { immediate: true },
)

function sampleMonth(from: string) {
  const days = daysInMonth(Number(from.slice(0, 4)), Number(from.slice(5, 7)))
  return { from: `${from.slice(0, 7)}-01`, to: `${from.slice(0, 7)}-${days}` }
}

function sampleProgress(budget: AdvancedBudget): AdvancedBudgetProgress | null {
  const overview = view.value
  if (!overview || budget.scope === 'store') return null
  const month = sampleMonth(overview.summary.period.from)
  const spentMinor =
    budget.scope === 'total'
      ? overview.summary.totalMinor
      : overview.byCategory.items
          .filter((item) => budget.categories.some((slug) => slug === item.slug))
          .reduce((sum, item) => sum + item.amountMinor, 0)
  return {
    budget,
    period: month,
    spentMinor,
    rolloverMinor: 0,
    effectiveLimitMinor:
      budget.period === 'month'
        ? budget.limitMinor
        : prorateBudgetLimit(budget.limitMinor, budget.period, month.from, month.to),
    matchesPeriod: budget.period === 'month',
  }
}

const budgetItems = computed<AdvancedBudgetProgress[]>(() => {
  if (!sample.value) return budgets.value?.items ?? []
  const overview = view.value
  if (!overview) return []
  const real = budgets.value?.items.map((item) => item.budget) ?? []
  const covered = new Set(real.flatMap((budget) => budget.categories))
  const examples = sampleBudgets(overview.summary.currency).filter(
    (budget) => !budget.categories.some((slug) => covered.has(slug)),
  )
  return [...examples, ...real].flatMap((budget) => {
    const item = sampleProgress(budget)
    return item ? [item] : []
  })
})

const merchantsLoading = computed(
  () => merchantsStatus.value === 'pending' || merchantsStatus.value === 'idle',
)

const merchantItems = computed(() => {
  if (sample.value && view.value) return sampleMerchantAnalytics(view.value.summary.currency).items
  if (merchantsStatus.value !== 'success') return []
  return merchants.value?.items ?? []
})

const breakdownItems = computed(() =>
  breakdown.value === 'merchants'
    ? merchantItems.value.map((item) => ({
        key: item.merchantId ?? 'none',
        label: item.name ?? t('analytics.merchants.none'),
        amountMinor: item.amountMinor,
      }))
    : (view.value?.byCategory.items ?? []).map((item) => ({
        key: item.slug + (item.categoryId ?? ''),
        label: t(`category.${item.slug}`),
        amountMinor: item.amountMinor,
      })),
)

const maxCategory = computed(() => {
  const amounts = breakdownItems.value.map((item) => Math.abs(item.amountMinor))
  return Math.max(1, ...amounts)
})

const timelineTitle = computed(() => {
  if (granularity.value === 'week') return t('analytics.timeline.week')
  if (granularity.value === 'month') return t('analytics.timeline.month')
  return t('analytics.timeline')
})

const previousText = computed(() => {
  const summary = view.value?.summary
  if (!summary) return ''
  const amount = formatMoney(summary.previousPeriod.totalMinor, summary.currency)
  const current = applied.value.preset
  const key = current === 'custom' ? 'analytics.previous' : `analytics.previous.${current}`
  return t(key, { amount })
})

const monthFormatter = new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' })

function pointLabel(iso: string) {
  if (granularity.value === 'month') {
    return monthFormatter.format(new Date(`${iso}T00:00:00.000Z`)).replace('.', '')
  }
  if (granularity.value === 'week') return `${iso.slice(8, 10)}.${iso.slice(5, 7)}`
  return dayNumber(iso)
}

const dayLabels = computed(
  () => view.value?.timeline.points.map((point) => pointLabel(point.date)) ?? [],
)
const dayValues = computed(
  () => view.value?.timeline.points.map((point) => point.amountMinor) ?? [],
)
const dayCaptions = computed(() => view.value?.timeline.points.map((point) => point.date) ?? [])
const pieItems = computed(() => breakdownItems.value.filter((item) => item.amountMinor > 0))

function changeText(percent: number | null) {
  if (percent === null) return t('analytics.changeNoBase')
  if (percent === 0) return t('analytics.changeFlat')
  if (percent > 0) return t('analytics.changeUp', { percent })
  return t('analytics.changeDown', { percent: Math.abs(percent) })
}

function dayNumber(iso: string) {
  return String(Number(iso.slice(8, 10)))
}
</script>

<template>
  <div class="mx-auto w-full max-w-3xl px-4 py-6">
    <h1 class="text-lg font-semibold text-(--ui-text-highlighted) sm:text-xl">
      {{ t('analytics.title') }}
    </h1>

    <div class="mt-4 flex flex-wrap items-end gap-2">
      <USelect
        v-model="preset"
        :items="presetItems"
        value-key="value"
        size="sm"
        icon="i-lucide-calendar-range"
        class="w-44"
        :aria-label="t('analytics.range.label')"
      />
      <template v-if="preset === 'custom'">
        <UInput
          v-model="customFrom"
          type="date"
          size="sm"
          class="tabular w-40"
          :max="customTo || undefined"
          :aria-label="t('analytics.range.from')"
          :color="customError ? 'error' : undefined"
          :highlight="Boolean(customError)"
        >
          <template #leading>
            <span class="text-xs text-(--ui-text-muted)">{{ t('analytics.range.from') }}</span>
          </template>
        </UInput>
        <UInput
          v-model="customTo"
          type="date"
          size="sm"
          class="tabular w-40"
          :min="customFrom || undefined"
          :aria-label="t('analytics.range.to')"
          :color="customError ? 'error' : undefined"
          :highlight="Boolean(customError)"
        >
          <template #leading>
            <span class="text-xs text-(--ui-text-muted)">{{ t('analytics.range.to') }}</span>
          </template>
        </UInput>
      </template>
    </div>
    <p v-if="customError" class="mt-1 text-sm text-(--ui-error)">{{ customError }}</p>

    <div v-if="status === 'pending'" class="py-16 text-center">
      <UIcon name="i-lucide-loader-circle" class="size-6 animate-spin text-(--ui-text-muted)" />
    </div>

    <div
      v-else-if="error"
      class="mt-6 rounded-lg border border-(--ui-border) px-6 py-10 text-center"
    >
      <p class="text-sm text-(--ui-text-muted)">{{ t('analytics.error') }}</p>
      <UButton class="mt-4" color="neutral" variant="soft" @click="refresh()">
        {{ t('analytics.retry') }}
      </UButton>
    </div>

    <template v-else-if="view">
      <UAlert
        v-if="sample"
        class="mt-4"
        color="primary"
        variant="soft"
        icon="i-lucide-info"
        :title="t('analytics.sample')"
      />

      <p class="mt-1 text-sm text-(--ui-text-muted)">
        {{ t('analytics.period', { from: view.summary.period.from, to: view.summary.period.to }) }}
      </p>

      <p class="tabular mt-4 text-3xl font-semibold text-(--ui-text-highlighted)">
        {{ formatMoney(view.summary.totalMinor, view.summary.currency) }}
      </p>
      <p class="mt-1 text-sm text-(--ui-text-muted)">
        {{ t('analytics.receiptCount', { count: view.summary.receiptCount }) }}
        <span class="mx-1 text-(--ui-text-dimmed)">·</span>
        {{
          t('analytics.average', {
            amount: formatMoney(view.summary.averageReceiptMinor, view.summary.currency),
          })
        }}
      </p>
      <p class="mt-1 text-sm text-(--ui-text-muted)">
        {{ previousText }}
        <span class="mx-1 text-(--ui-text-dimmed)">·</span>
        {{ changeText(view.summary.previousPeriod.changePercent) }}
      </p>

      <ul v-if="view.summary.excludedCurrencies.length" class="mt-3 space-y-1">
        <li
          v-for="excluded in view.summary.excludedCurrencies"
          :key="excluded.currency"
          class="text-sm text-(--ui-warning)"
        >
          {{
            t('analytics.excluded', {
              count: excluded.receiptCount,
              currency: excluded.currency,
            })
          }}
        </li>
      </ul>

      <div
        v-if="view.summary.receiptCount === 0"
        class="mt-8 rounded-lg border border-dashed border-(--ui-border) px-6 py-12 text-center"
      >
        <p class="text-sm font-medium text-(--ui-text-highlighted)">
          {{
            view.summary.excludedCurrencies.length
              ? t('analytics.emptyBase', { currency: view.summary.currency })
              : t('analytics.empty')
          }}
        </p>
        <p class="mt-1 text-sm text-(--ui-text-muted)">{{ t('analytics.emptyHint') }}</p>
        <UButton class="mt-4" to="/receipts/new" color="primary" icon="i-lucide-plus">
          {{ t('nav.add') }}
        </UButton>
      </div>

      <template v-else>
        <section class="mt-8" :aria-label="t('analytics.budgets.title')">
          <h2
            class="mb-3 flex items-baseline gap-3 text-sm font-semibold text-(--ui-text-highlighted)"
          >
            {{ t('analytics.budgets.title') }}
            <NuxtLink
              to="/account"
              class="text-xs font-normal text-(--ui-text-muted) underline-offset-2 hover:underline"
            >
              {{ t('analytics.budgets.manage') }}
            </NuxtLink>
          </h2>
          <p v-if="budgetsError" class="text-sm text-(--ui-error)">
            {{ t('analytics.budgets.loadError') }}
          </p>
          <p v-else-if="budgets && !budgetItems.length" class="text-sm text-(--ui-text-muted)">
            {{ t('analytics.budgets.empty') }}
          </p>
          <template v-else-if="budgetView">
            <p v-if="sample" class="-mt-1 mb-2 text-xs text-(--ui-text-muted)">
              {{ t('analytics.budgets.sampleNote') }}
            </p>
            <ul
              :class="
                budgetView === 'compact'
                  ? 'divide-y divide-(--ui-border) rounded-lg border border-(--ui-border) px-3'
                  : 'space-y-3'
              "
            >
              <li v-for="item in budgetItems" :key="item.budget.id">
                <AdvancedBudgetCard
                  :item="item"
                  :compact="budgetView === 'compact'"
                  :hide-period="sample"
                  :report-period="sample ? 'month' : budgets?.reportPeriod"
                />
              </li>
            </ul>
          </template>
        </section>

        <section class="mt-8" :aria-label="t(`analytics.breakdown.${breakdown}`)">
          <div class="mb-3 flex flex-wrap gap-2">
            <UButton
              v-for="key in BREAKDOWNS"
              :key="key"
              :label="t(`analytics.breakdown.${key}`)"
              size="sm"
              :color="breakdown === key ? 'primary' : 'neutral'"
              :variant="breakdown === key ? 'subtle' : 'soft'"
              :aria-pressed="breakdown === key"
              @click="selectBreakdown(key)"
            />
          </div>
          <div
            v-if="breakdown === 'merchants' && !sample && merchantsLoading"
            class="py-16 text-center"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-6 animate-spin text-(--ui-text-muted)"
            />
          </div>
          <div
            v-else-if="breakdown === 'merchants' && !sample && merchantsError"
            class="rounded-lg border border-(--ui-border) px-6 py-10 text-center"
          >
            <p class="text-sm text-(--ui-text-muted)">{{ t('analytics.error') }}</p>
            <UButton class="mt-4" color="neutral" variant="soft" @click="refreshMerchants()">
              {{ t('analytics.retry') }}
            </UButton>
          </div>
          <p
            v-else-if="breakdown === 'merchants' && !merchantItems.length"
            class="text-sm text-(--ui-text-muted)"
          >
            {{ t('analytics.merchants.empty') }}
          </p>
          <ul v-else class="space-y-3">
            <li v-for="item in breakdownItems" :key="item.key">
              <div class="mb-1 flex items-baseline justify-between gap-3 text-sm">
                <span class="min-w-0 truncate text-(--ui-text)">
                  {{ item.label }}
                </span>
                <span class="tabular shrink-0 text-(--ui-text-highlighted)">
                  {{ formatMoney(item.amountMinor, view.summary.currency) }}
                </span>
              </div>
              <div class="h-2 overflow-hidden rounded-full bg-(--ui-bg-elevated)">
                <div
                  class="h-full rounded-full"
                  :class="item.amountMinor < 0 ? 'bg-(--ui-error)' : 'bg-(--ui-primary)'"
                  :style="{
                    width: `${Math.max(2, Math.round((Math.abs(item.amountMinor) / maxCategory) * 100))}%`,
                  }"
                  role="img"
                  :aria-label="`${item.label} ${formatMoney(item.amountMinor, view.summary.currency)}`"
                />
              </div>
            </li>
          </ul>
        </section>

        <section class="mt-8" :aria-label="timelineTitle">
          <h2 class="mb-3 text-sm font-semibold text-(--ui-text-highlighted)">
            {{ timelineTitle }}
          </h2>
          <AnalyticsChart
            kind="bar"
            :labels="dayLabels"
            :values="dayValues"
            :captions="dayCaptions"
            :currency="view.summary.currency"
          />
        </section>

        <section
          v-if="
            breakdown === 'categories' ||
            sample ||
            (merchantsStatus === 'success' && merchantItems.length > 0)
          "
          class="mt-8"
          :aria-label="t('analytics.chart.pie')"
        >
          <h2 class="mb-3 text-sm font-semibold text-(--ui-text-highlighted)">
            {{ t('analytics.chart.pie') }}
          </h2>
          <AnalyticsChart
            kind="pie"
            :labels="pieItems.map((item) => item.label)"
            :values="pieItems.map((item) => item.amountMinor)"
            :currency="view.summary.currency"
          />
        </section>
      </template>
    </template>
  </div>
</template>
