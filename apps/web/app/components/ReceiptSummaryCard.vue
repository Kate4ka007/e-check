<script setup lang="ts">
import type { ConfidenceLevel, FieldSource, ReceiptValidation } from '@receipt-tracker/contracts'
import { currencyOptions } from '~/utils/currencyOptions'
import { inputUi, selectUi } from '~/utils/formUi'

defineProps<{
  fieldSources: {
    merchantName?: FieldSource
    purchasedAt?: FieldSource
    purchasedTime?: FieldSource
    currency?: FieldSource
    discountTotalMinor?: FieldSource
    totalMinor?: FieldSource
  }
  purchasedAtConfidence?: ConfidenceLevel | null
  currencyConfidence?: ConfidenceLevel | null
  validation: ReceiptValidation
  currencyCode: string | null
}>()

const merchantName = defineModel<string>('merchantName', { required: true })
const purchasedAt = defineModel<string | undefined>('purchasedAt')
const purchasedTime = defineModel<string | undefined>('purchasedTime')
const currency = defineModel<string | undefined>('currency')
const discountTotal = defineModel<number | null>('discountTotal', { required: true })
const totalMinor = defineModel<number | null>('totalMinor', { required: true })

/** В поле «Скидки» показываем положительную сумму, в данных — отрицательную. */
const discountAmount = computed({
  get: () => {
    if (discountTotal.value === null) return null
    return Math.abs(discountTotal.value)
  },
  set: (value: number | null) => {
    if (value === null || value === 0) {
      discountTotal.value = value
      return
    }
    discountTotal.value = -Math.abs(value)
  },
})

const { t } = useT()
</script>

<template>
  <div
    class="overflow-hidden rounded-xl border border-(--ui-border) bg-(--ui-bg) shadow-sm"
    data-tour="fields"
  >
    <div class="p-4">
      <div class="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <ReceiptField
          :label="t('receipt.field.merchant')"
          icon="i-lucide-store"
          :source="fieldSources.merchantName"
        >
          <UInput
            v-model="merchantName"
            :placeholder="t('receipt.field.merchantPlaceholder')"
            size="xs"
            :ui="inputUi"
            class="w-full"
          />
        </ReceiptField>

        <ReceiptField
          :label="t('receipt.field.purchasedAt')"
          icon="i-lucide-calendar"
          :source="fieldSources.purchasedAt"
          :confidence="purchasedAtConfidence"
        >
          <UInput
            v-model="purchasedAt"
            type="date"
            size="xs"
            :ui="inputUi"
            class="w-full tabular"
          />
        </ReceiptField>

        <ReceiptField
          :label="t('receipt.field.currency')"
          icon="i-lucide-coins"
          :source="fieldSources.currency"
          :confidence="currencyConfidence"
        >
          <USelect
            v-model="currency"
            :items="currencyOptions"
            value-key="value"
            size="xs"
            :ui="selectUi"
            class="w-full"
          />
        </ReceiptField>

        <ReceiptField
          :label="t('receipt.field.purchasedTime')"
          icon="i-lucide-clock"
          :source="fieldSources.purchasedTime"
        >
          <UInput
            v-model="purchasedTime"
            type="time"
            size="xs"
            :ui="inputUi"
            class="w-full tabular"
          />
        </ReceiptField>

        <ReceiptField
          :label="t('receipt.field.discountTotal')"
          icon="i-lucide-tag"
          :source="fieldSources.discountTotalMinor"
          muted
        >
          <MoneyInput
            v-model="discountAmount"
            :currency="currencyCode"
            align="left"
            class="w-full"
          />
        </ReceiptField>

        <ReceiptField
          :label="t('receipt.field.total')"
          icon="i-lucide-sigma"
          :source="fieldSources.totalMinor"
          muted
        >
          <MoneyInput v-model="totalMinor" :currency="currencyCode" align="right" class="w-full" />
        </ReceiptField>
      </div>

      <ReceiptSumCheck
        data-tour="sum-check"
        class="mt-3"
        embedded
        :validation="validation"
        :total-minor="totalMinor"
        :currency="currencyCode"
      />
    </div>
  </div>
</template>
