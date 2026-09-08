<script setup lang="ts">
import {
  ITEM_UNIT,
  LINE_TYPE,
  SYSTEM_CATEGORIES,
  formatMoney,
  type ReceiptItem,
} from '@receipt-tracker/contracts'
import { categoryAppearance } from '~/utils/categoryAppearance'
import { inputUi, inputUiRight, selectUi } from '~/utils/formUi'

/**
 * Редактор позиций чека.
 *
 * Скидки отдельной строкой на чеке в списке не показываются: они висят
 * на товаре сверху (% и название). В данных это по-прежнему строки
 * DISCOUNT — так сохраняется сверка сумм.
 */
const items = defineModel<ReceiptItem[]>({ required: true })

const props = defineProps<{ currency: string | null }>()

const { t } = useT()

const categoryOptions = computed(() =>
  SYSTEM_CATEGORIES.map((category) => ({
    label: t(category.nameKey),
    value: category.id,
    icon: categoryAppearance(category.id).icon,
  })),
)

const unitOptions = ITEM_UNIT.map((unit) => ({ label: t(`unit.${unit}`), value: unit }))

const lineTypeOptions = LINE_TYPE.map((lineType) => ({
  label: t(`lineType.${lineType}`),
  value: lineType,
}))

const tableCols =
  '@min-[42rem]/receipt-items:grid-cols-[minmax(9rem,1fr)_7.25rem_5.25rem_5.25rem_5.75rem_9rem_1.75rem]'

type DisplayRow = {
  itemIndex: number
  discountIndexes: number[]
}

const displayRows = computed<DisplayRow[]>(() => {
  const rows: DisplayRow[] = []
  for (let index = 0; index < items.value.length; index++) {
    const item = items.value[index]!
    if (item.lineType === 'DISCOUNT') {
      const last = rows.at(-1)
      const lastItem = last ? items.value[last.itemIndex] : undefined
      if (last && lastItem?.lineType === 'ITEM') {
        last.discountIndexes.push(index)
        continue
      }
    }
    rows.push({ itemIndex: index, discountIndexes: [] })
  }
  return rows
})

function itemAt(index: number): ReceiptItem | undefined {
  return items.value[index]
}

function addItem() {
  items.value = [
    ...items.value,
    {
      id: `new-${crypto.randomUUID()}`,
      position: items.value.length + 1,
      name: '',
      lineType: 'ITEM',
      quantity: '1',
      unit: 'PCS',
      unitPriceMinor: null,
      totalPriceMinor: 0,
      categoryId: 'other',
      confidence: null,
    },
  ]
}

function addDiscountFor(itemIndex: number) {
  const source = items.value[itemIndex]
  if (!source || source.lineType !== 'ITEM') return

  const row = displayRows.value.find((entry) => entry.itemIndex === itemIndex)
  if (row && row.discountIndexes.length > 0) return

  const discount: ReceiptItem = {
    id: `new-${crypto.randomUUID()}`,
    position: itemIndex + 2,
    name: t('lineType.DISCOUNT'),
    lineType: 'DISCOUNT',
    quantity: '1',
    unit: 'PCS',
    unitPriceMinor: null,
    totalPriceMinor: 0,
    categoryId: source.categoryId,
    confidence: null,
  }

  const next = [...items.value]
  next.splice(itemIndex + 1, 0, discount)
  items.value = next.map((item, position) => ({ ...item, position: position + 1 }))
}

function setDiscountMinor(discountIndex: number, value: number | null) {
  const item = items.value[discountIndex]
  if (!item) return
  const minor = value ?? 0
  item.totalPriceMinor = minor > 0 ? -minor : minor
}

function removeDiscounts(row: DisplayRow) {
  const remove = new Set(row.discountIndexes.map((index) => items.value[index]?.id).filter(Boolean))
  items.value = items.value
    .filter((item) => !remove.has(item.id))
    .map((item, position) => ({ ...item, position: position + 1 }))
}

function removeRow(row: DisplayRow) {
  const remove = new Set([
    items.value[row.itemIndex]?.id,
    ...row.discountIndexes.map((index) => items.value[index]?.id),
  ])
  items.value = items.value
    .filter((item) => !remove.has(item.id))
    .map((item, position) => ({ ...item, position: position + 1 }))
}

function discountPercent(row: DisplayRow): string | null {
  const item = items.value[row.itemIndex]
  if (!item || item.totalPriceMinor <= 0 || row.discountIndexes.length === 0) return null
  const discountMinor = row.discountIndexes.reduce(
    (sum, index) => sum + Math.abs(items.value[index]?.totalPriceMinor ?? 0),
    0,
  )
  const percent = (discountMinor / item.totalPriceMinor) * 100
  if (!Number.isFinite(percent) || percent < 0.5) return null
  return `−${Math.round(percent)}%`
}

function discountCaption(row: DisplayRow): string {
  return row.discountIndexes
    .map((index) => items.value[index]?.name?.trim())
    .filter((name): name is string => Boolean(name))
    .join(', ')
}

function categoryUi(categoryId: string | null) {
  const look = categoryAppearance(categoryId)
  return {
    ...selectUi,
    base: `${selectUi.base} ${look.chip} ${look.focus}`,
  }
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-baseline justify-between">
      <h2 class="text-sm font-medium text-(--ui-text-highlighted)">
        {{ t('receipt.items.title') }}
        <span class="ml-1 font-normal text-(--ui-text-dimmed)">{{ displayRows.length }}</span>
      </h2>
    </div>

    <p
      v-if="displayRows.length === 0"
      class="rounded-lg bg-(--ui-bg-elevated) px-3 py-4 text-sm text-(--ui-text-muted)"
    >
      {{ t('receipt.items.empty') }}
    </p>

    <div class="-mx-1 overflow-x-auto px-1 @container/receipt-items">
      <div class="space-y-2">
        <div
          v-if="displayRows.length > 0"
          class="hidden gap-x-3 px-1 text-xs text-(--ui-text-dimmed) @min-[42rem]/receipt-items:grid"
          :class="tableCols"
        >
          <span>{{ t('receipt.items.name') }}</span>
          <span>{{ t('receipt.items.quantity') }}</span>
          <span class="text-right">{{ t('receipt.items.unitPrice') }}</span>
          <span class="text-right">{{ t('receipt.items.total') }}</span>
          <span>{{ t('receipt.items.discount') }}</span>
          <span class="min-w-0 truncate">{{ t('receipt.items.category') }}</span>
          <span />
        </div>

        <ul class="space-y-2">
          <li
            v-for="row in displayRows"
            :key="itemAt(row.itemIndex)!.id"
            class="rounded-lg border border-(--ui-border) p-2 @min-[42rem]/receipt-items:border-0 @min-[42rem]/receipt-items:p-0"
          >
            <div
              class="grid gap-2 @min-[42rem]/receipt-items:items-start @min-[42rem]/receipt-items:gap-x-3"
              :class="tableCols"
            >
              <div
                class="col-span-full flex items-start gap-1.5 @min-[42rem]/receipt-items:contents"
              >
                <div class="min-w-0 flex-1 @min-[42rem]/receipt-items:col-start-1">
                  <div class="flex h-7 items-center gap-1.5 @min-[42rem]/receipt-items:h-8">
                    <UIcon
                      v-if="itemAt(row.itemIndex)!.confidence === 'LOW'"
                      name="i-lucide-circle-alert"
                      class="size-3.5 shrink-0 text-(--ui-warning)"
                      :title="t('receipt.confidence.low')"
                    />
                    <UInput
                      v-model="items[row.itemIndex]!.name"
                      :placeholder="t('receipt.items.newName')"
                      size="xs"
                      :ui="inputUi"
                      class="min-w-0 flex-1"
                    />
                    <USelect
                      v-if="itemAt(row.itemIndex)!.lineType !== 'ITEM'"
                      v-model="items[row.itemIndex]!.lineType"
                      :items="lineTypeOptions"
                      value-key="value"
                      size="xs"
                      :ui="selectUi"
                      class="w-[7.5rem] shrink-0"
                      :aria-label="t('receipt.items.type')"
                    />
                  </div>
                  <p
                    v-if="row.discountIndexes.length > 0"
                    class="mt-1 flex min-w-0 items-center gap-1.5"
                  >
                    <span
                      v-if="discountPercent(row)"
                      class="inline-flex shrink-0 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400"
                    >
                      {{ discountPercent(row) }}
                    </span>
                    <span class="truncate text-[11px] text-(--ui-text-muted)">
                      {{ discountCaption(row) }}
                    </span>
                  </p>
                </div>
                <UButton
                  icon="i-lucide-trash-2"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="h-7 shrink-0 @min-[42rem]/receipt-items:col-start-7 @min-[42rem]/receipt-items:row-start-1 @min-[42rem]/receipt-items:h-8"
                  :aria-label="t('receipt.items.remove')"
                  @click="removeRow(row)"
                />
              </div>

              <div
                class="col-span-full grid grid-cols-[3.25rem_3.75rem_1fr_1fr] items-center gap-1.5 @min-[42rem]/receipt-items:contents"
              >
                <div
                  class="col-span-2 grid grid-cols-[3.25rem_3.75rem] gap-1.5 @min-[42rem]/receipt-items:col-start-2 @min-[42rem]/receipt-items:row-start-1 @min-[42rem]/receipt-items:flex @min-[42rem]/receipt-items:h-8 @min-[42rem]/receipt-items:gap-1"
                >
                  <UInput
                    v-model="items[row.itemIndex]!.quantity"
                    size="xs"
                    :ui="inputUiRight"
                    class="tabular w-full @min-[42rem]/receipt-items:w-[3.25rem] @min-[42rem]/receipt-items:shrink-0"
                    inputmode="decimal"
                    :aria-label="t('receipt.items.quantity')"
                  />
                  <USelect
                    v-model="items[row.itemIndex]!.unit"
                    :items="unitOptions"
                    value-key="value"
                    size="xs"
                    :ui="selectUi"
                    class="w-full min-w-0 @min-[42rem]/receipt-items:w-[3.5rem]"
                    :aria-label="'unit'"
                  />
                </div>

                <div
                  class="min-w-0 @min-[42rem]/receipt-items:col-start-3 @min-[42rem]/receipt-items:row-start-1 @min-[42rem]/receipt-items:h-8"
                >
                  <MoneyInput
                    v-model="items[row.itemIndex]!.unitPriceMinor"
                    :currency="props.currency"
                    :placeholder="t('common.notSet')"
                    size="xs"
                  />
                </div>

                <div
                  class="min-w-0 @min-[42rem]/receipt-items:col-start-4 @min-[42rem]/receipt-items:row-start-1 @min-[42rem]/receipt-items:h-8"
                >
                  <MoneyInput
                    v-model="items[row.itemIndex]!.totalPriceMinor"
                    :currency="props.currency"
                    size="xs"
                  />
                </div>
              </div>

              <div
                class="col-span-full flex h-7 min-w-0 items-center @min-[42rem]/receipt-items:col-start-5 @min-[42rem]/receipt-items:row-start-1 @min-[42rem]/receipt-items:h-8"
              >
                <UButton
                  v-if="
                    itemAt(row.itemIndex)!.lineType === 'ITEM' && row.discountIndexes.length === 0
                  "
                  color="success"
                  variant="soft"
                  size="xs"
                  class="discount-add-btn"
                  :aria-label="t('receipt.items.addDiscount')"
                  :title="t('receipt.items.addDiscount')"
                  @click="addDiscountFor(row.itemIndex)"
                >
                  <UIcon name="i-lucide-plus" class="size-3 shrink-0" />
                  <span>{{ t('receipt.items.discountShort') }}</span>
                </UButton>
                <div v-else-if="row.discountIndexes.length > 0" class="discount-field">
                  <MoneyInput
                    :model-value="itemAt(row.discountIndexes[0]!)!.totalPriceMinor"
                    :currency="props.currency"
                    size="xs"
                    @update:model-value="setDiscountMinor(row.discountIndexes[0]!, $event)"
                  />
                  <button
                    type="button"
                    class="discount-field__clear"
                    :aria-label="t('receipt.items.removeDiscount')"
                    :title="t('receipt.items.removeDiscount')"
                    @click="removeDiscounts(row)"
                  >
                    <UIcon name="i-lucide-x" class="size-3.5" />
                  </button>
                </div>
              </div>

              <USelect
                :model-value="itemAt(row.itemIndex)!.categoryId ?? undefined"
                :items="categoryOptions"
                value-key="value"
                :icon="categoryAppearance(itemAt(row.itemIndex)!.categoryId).icon"
                size="xs"
                :ui="categoryUi(itemAt(row.itemIndex)!.categoryId)"
                class="receipt-category-select col-span-full min-w-0 @min-[42rem]/receipt-items:col-start-6 @min-[42rem]/receipt-items:row-start-1 @min-[42rem]/receipt-items:h-8 cursor-pointer"
                :aria-label="t('receipt.items.category')"
                @update:model-value="items[row.itemIndex]!.categoryId = ($event as string) ?? null"
              />
            </div>
          </li>
        </ul>
      </div>
    </div>

    <div class="flex items-center justify-between gap-3">
      <UButton
        icon="i-lucide-plus"
        color="neutral"
        variant="soft"
        size="sm"
        :label="t('receipt.items.add')"
        @click="addItem"
      />

      <span
        v-if="items.length > 0"
        class="tabular shrink-0 text-xs text-(--ui-text-muted) lg:text-sm"
      >
        {{
          formatMoney(
            items.reduce((sum, item) => sum + item.totalPriceMinor, 0),
            props.currency,
          )
        }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.discount-add-btn {
  display: inline-flex;
  height: 1.75rem;
  width: 5.5rem;
  align-items: center;
  justify-content: center;
  gap: 0.125rem;
  padding-inline: 0.375rem;
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.125rem;
  cursor: pointer;
  transition: background-color 0.2s ease-in-out;
}

@media (min-width: 1024px) {
  .discount-add-btn {
    height: 2rem;
    font-size: 0.875rem;
    line-height: 1.25rem;
  }
}

.discount-field {
  position: relative;
  width: 5.5rem;
  flex-shrink: 0;
}

.discount-field :deep(input) {
  padding-right: 1.625rem;
}

.discount-field__clear {
  position: absolute;
  top: 50%;
  transform: translate(0, -50%);
  right: 0.25rem;
  bottom: 0;
  display: flex;
  width: 1.25rem;
  height: 1.25rem;
  align-items: center;
  justify-content: center;
  border-radius: 0.25rem;
  color: var(--ui-text-dimmed);
  cursor: pointer;
}

.discount-field__clear:hover {
  color: var(--ui-text-highlighted);
  background: color-mix(in srgb, var(--ui-text-dimmed) 12%, transparent);
}
</style>
