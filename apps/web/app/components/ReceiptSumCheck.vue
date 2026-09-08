<script setup lang="ts">
import { formatMoney, type ReceiptValidation } from '@receipt-tracker/contracts'

/**
 * Сверка суммы позиций с итогом.
 *
 * Расхождение — предупреждение, а не ошибка: на реальных чеках бывают
 * округления, скидки на весь чек и строки, которые модель не разобрала.
 */
const props = defineProps<{
  validation: ReceiptValidation
  totalMinor: number | null
  currency: string | null
  embedded?: boolean
}>()

const { t } = useT()

const state = computed(() => {
  if (props.totalMinor === null) return 'noTotal'
  return props.validation.matchesTotal ? 'ok' : 'mismatch'
})

const tone = computed(() =>
  state.value === 'ok' ? 'success' : state.value === 'noTotal' ? 'neutral' : 'warning',
)
</script>

<template>
  <div
    class="flex min-w-0 flex-col gap-2 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3 sm:gap-y-2"
    :class="
      embedded
        ? [
            'rounded-lg px-3 py-2.5',
            tone === 'success'
              ? 'bg-(--ui-success)/10 text-(--ui-success)'
              : tone === 'warning'
                ? 'bg-(--ui-warning)/10 text-(--ui-warning)'
                : 'bg-(--ui-bg-elevated) text-(--ui-text-muted)',
          ]
        : [
            'rounded-lg px-3 py-2',
            tone === 'success'
              ? 'bg-(--ui-success)/10 text-(--ui-success)'
              : tone === 'warning'
                ? 'bg-(--ui-warning)/10 text-(--ui-warning)'
                : 'bg-(--ui-bg-elevated) text-(--ui-text-muted)',
          ]
    "
  >
    <span class="flex min-w-0 items-center gap-2 font-medium">
      <span
        class="flex size-5 shrink-0 items-center justify-center rounded-full"
        :class="
          tone === 'success'
            ? 'bg-(--ui-success) text-white'
            : tone === 'warning'
              ? 'bg-(--ui-warning) text-white'
              : 'bg-(--ui-text-dimmed) text-white'
        "
      >
        <UIcon
          :name="
            state === 'ok'
              ? 'i-lucide-check'
              : state === 'noTotal'
                ? 'i-lucide-minus'
                : 'i-lucide-triangle-alert'
          "
          class="size-3"
        />
      </span>
      {{
        state === 'ok'
          ? t('receipt.sum.matches')
          : state === 'noTotal'
            ? t('receipt.sum.noTotal')
            : t('receipt.sum.mismatch')
      }}
    </span>

    <div
      v-if="embedded && state !== 'noTotal'"
      class="hidden h-4 w-px shrink-0 bg-current opacity-25 sm:block"
      aria-hidden="true"
    />

    <div v-if="state !== 'noTotal'" class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span class="tabular text-(--ui-text-muted)">
        {{ t('receipt.sum.itemsLabel') }}
        {{ formatMoney(validation.itemsSumMinor, currency) }}
      </span>

      <span
        v-if="embedded && totalMinor !== null"
        class="hidden h-4 w-px shrink-0 bg-current opacity-25 sm:block"
        aria-hidden="true"
      />

      <span v-if="totalMinor !== null" class="tabular text-(--ui-text-muted)">
        {{ t('receipt.sum.totalLabel') }} {{ formatMoney(totalMinor, currency) }}
      </span>
    </div>

    <span v-if="state === 'mismatch'" class="tabular font-medium">
      {{ t('receipt.sum.difference') }}
      {{ formatMoney(validation.differenceMinor, currency) }}
    </span>

    <span v-if="state === 'mismatch'" class="w-full text-xs text-(--ui-text-dimmed)">
      {{ t('receipt.sum.mismatchHint') }}
    </span>
  </div>
</template>
