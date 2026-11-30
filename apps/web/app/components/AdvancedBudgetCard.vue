<script setup lang="ts">
import {
  analyticsRangeDays,
  budgetUsage,
  formatMoney,
  type AdvancedBudgetPeriod,
  type AdvancedBudgetProgress,
} from '@receipt-tracker/contracts'

const props = defineProps<{
  item: AdvancedBudgetProgress
  reportPeriod?: AdvancedBudgetPeriod | null
  compact?: boolean
  hidePeriod?: boolean
}>()

const { t } = useT()

const LEVEL_COLOR = { ok: 'primary', warning: 'warning', over: 'error' } as const
const LEVEL_TEXT = {
  ok: 'text-(--ui-text-muted)',
  warning: 'text-(--ui-warning)',
  over: 'text-(--ui-error)',
} as const

const usage = computed(() =>
  budgetUsage(
    props.item.spentMinor,
    props.item.effectiveLimitMinor,
    props.item.budget.warningPercent,
  ),
)

const title = computed(() => budgetTitle(props.item.budget))

const scopeText = computed(() => {
  const budget = props.item.budget
  const named = Boolean(budget.name.trim())
  if (budget.scope === 'store') {
    const match =
      budget.storeMatch === 'exact'
        ? t('account.budgets.matchExact')
        : t('account.budgets.matchContains')
    return named ? `${budgetScopeTitle(budget)} (${match})` : match
  }
  return named ? budgetScopeTitle(budget) : ''
})

const scaledText = computed(() => {
  const item = props.item
  if (item.matchesPeriod) return ''
  const days = analyticsRangeDays(item.period.from, item.period.to) ?? 0
  const per = props.reportPeriod
    ? t(`account.budgets.per.${props.reportPeriod}`)
    : t('account.budgets.perDays', { days })
  return t('account.budgets.scaled', {
    limit: money(item.budget.limitMinor),
    per: t(`account.budgets.per.${item.budget.period}`),
    scaled: money(item.effectiveLimitMinor),
    reportPer: per,
  })
})

function money(amount: number) {
  return formatMoney(amount, props.item.budget.currency)
}
</script>

<template>
  <div v-if="compact" class="py-2.5">
    <div class="flex items-baseline justify-between gap-3 text-sm">
      <span class="min-w-0 truncate text-(--ui-text-highlighted)">{{ title }}</span>
      <span class="tabular shrink-0 text-(--ui-text-highlighted)">
        {{
          t('account.budgets.amounts', {
            spent: money(item.spentMinor),
            limit: money(item.effectiveLimitMinor),
          })
        }}
      </span>
    </div>
    <UProgress
      class="mt-1.5"
      :model-value="Math.min(100, usage.percent)"
      :max="100"
      size="xs"
      :color="LEVEL_COLOR[usage.level]"
    />
    <p class="mt-1 text-xs" :class="LEVEL_TEXT[usage.level]">
      {{
        usage.remainingMinor >= 0
          ? t('account.budgets.left', { amount: money(usage.remainingMinor) })
          : t('account.budgets.over', { amount: money(-usage.remainingMinor) })
      }}
    </p>
  </div>
  <div v-else class="rounded-lg border border-(--ui-border) p-4">
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="truncate text-sm font-semibold text-(--ui-text-highlighted)">
          {{ title }}
        </p>
        <p v-if="scopeText" class="mt-0.5 text-xs text-(--ui-text-muted)">{{ scopeText }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <slot name="actions" />
      </div>
    </div>

    <div class="mt-2 flex flex-wrap gap-1">
      <UBadge color="neutral" variant="soft" size="sm">
        {{ t(`account.budgets.period.${item.budget.period}`) }}
      </UBadge>
      <UBadge v-if="item.budget.rollover" color="neutral" variant="soft" size="sm">
        {{ t('account.budgets.rolloverOn') }}
      </UBadge>
      <UBadge color="neutral" variant="soft" size="sm">
        {{ t('account.budgets.threshold', { percent: item.budget.warningPercent }) }}
      </UBadge>
    </div>

    <div class="mt-3 mb-1 flex items-baseline justify-between gap-3 text-sm">
      <span v-if="scaledText" class="text-xs text-(--ui-text-dimmed)">{{ scaledText }}</span>
      <span v-else-if="hidePeriod" />
      <span v-else class="text-xs text-(--ui-text-dimmed)">
        {{
          t('account.budgets.range', {
            from: formatShortDate(item.period.from),
            to: formatShortDate(item.period.to),
          })
        }}
      </span>
      <span class="tabular shrink-0 text-(--ui-text-highlighted)">
        {{
          t('account.budgets.amounts', {
            spent: money(item.spentMinor),
            limit: money(item.effectiveLimitMinor),
          })
        }}
      </span>
    </div>
    <UProgress
      :model-value="Math.min(100, usage.percent)"
      :max="100"
      size="sm"
      :color="LEVEL_COLOR[usage.level]"
    />
    <div class="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
      <span :class="LEVEL_TEXT[usage.level]">
        {{ t('account.budgets.spent', { percent: usage.percent }) }}
        <span class="mx-1 text-(--ui-text-dimmed)">·</span>
        {{
          usage.remainingMinor >= 0
            ? t('account.budgets.left', { amount: money(usage.remainingMinor) })
            : t('account.budgets.over', { amount: money(-usage.remainingMinor) })
        }}
      </span>
      <span v-if="item.rolloverMinor > 0" class="tabular text-(--ui-text-dimmed)">
        {{
          t('account.budgets.withRollover', {
            limit: money(item.budget.limitMinor),
            rollover: money(item.rolloverMinor),
          })
        }}
      </span>
    </div>
  </div>
</template>
