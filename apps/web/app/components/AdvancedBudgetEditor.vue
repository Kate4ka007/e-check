<script setup lang="ts">
import {
  ADVANCED_BUDGET_NAME_MAX,
  ADVANCED_BUDGET_PERIODS,
  ADVANCED_BUDGET_SCOPES,
  AdvancedBudgetInputSchema,
  BUDGET_LIMIT_MAX_MINOR,
  BUDGET_SLUGS,
  BUDGET_WARNING_PERCENT,
  normalizeStoreName,
  type AdvancedBudget,
  type AdvancedBudgetPeriod,
  type AdvancedBudgetScope,
  type BudgetSlug,
  type StoreMatch,
} from '@receipt-tracker/contracts'

const props = defineProps<{
  budget: AdvancedBudget | null
  currency: string
  stores: string[]
}>()

const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ saved: [] }>()

const { t } = useT()
const api = useApi()

const name = ref('')
const scope = ref<AdvancedBudgetScope>('categories')
const categories = ref<BudgetSlug[]>([])
const store = ref('')
const storeMatch = ref<StoreMatch>('contains')
const customStores = ref<string[]>([])
const period = ref<AdvancedBudgetPeriod>('month')
const limitMinor = ref<number | null>(null)
const rollover = ref(false)
const warningPercent = ref<number | null>(BUDGET_WARNING_PERCENT)
const saving = ref(false)
const error = ref<string | null>(null)

watch(open, (value) => {
  if (!value) return
  const budget = props.budget
  name.value = budget?.name ?? ''
  scope.value = budget?.scope ?? 'categories'
  categories.value = budget ? [...budget.categories] : []
  store.value = budget?.store ?? ''
  storeMatch.value = budget?.storeMatch ?? 'contains'
  customStores.value = budget?.store && budget.storeMatch === 'contains' ? [budget.store] : []
  period.value = budget?.period ?? 'month'
  limitMinor.value = budget?.limitMinor ?? null
  rollover.value = budget?.rollover ?? false
  warningPercent.value = budget?.warningPercent ?? BUDGET_WARNING_PERCENT
  error.value = null
})

watch([name, scope, categories, store, period, limitMinor, warningPercent], () => {
  error.value = null
})

const scopeItems = computed(() =>
  ADVANCED_BUDGET_SCOPES.map((value) => ({
    label: t(`account.budgets.scope.${value}`),
    value,
  })),
)

const periodItems = computed(() =>
  ADVANCED_BUDGET_PERIODS.map((value) => ({
    label: t(`account.budgets.period.${value}`),
    value,
  })),
)

const categoryItems = computed(() =>
  BUDGET_SLUGS.map((value) => ({ label: t(`category.${value}`), value })),
)

const namePlaceholder = computed(() => {
  const derived = budgetScopeTitle({
    name: '',
    scope: scope.value,
    categories: categories.value,
    store: store.value || null,
  })
  return derived && (scope.value !== 'store' || store.value)
    ? derived
    : t('account.form.namePlaceholder')
})

const knownStores = computed(() => new Set(props.stores.map(normalizeStoreName)))

const storeItems = computed(() => {
  const extra = [...customStores.value, store.value].filter(
    (name) => name && !knownStores.value.has(normalizeStoreName(name)),
  )
  return [...new Set([...extra, ...props.stores])]
})

function pickStore(value: string) {
  store.value = value
  storeMatch.value =
    knownStores.value.has(normalizeStoreName(value)) && !customStores.value.includes(value)
      ? 'exact'
      : 'contains'
}

function createStore(value: string) {
  const name = value.trim()
  if (!name) return
  customStores.value = [...customStores.value.filter((item) => item !== name), name]
  store.value = name
  storeMatch.value = 'contains'
}

function errorFor(path: string) {
  if (path === 'name') return t('account.form.error.nameLength')
  if (path === 'categories') return t('account.form.error.categories')
  if (path === 'store') return t('account.form.error.store')
  if (path === 'limitMinor') return t('account.form.error.limit')
  if (path === 'warningPercent') return t('account.form.error.warning')
  return t('account.form.error.save')
}

async function save() {
  if (limitMinor.value !== null && limitMinor.value > BUDGET_LIMIT_MAX_MINOR) {
    error.value = t('analytics.budgets.amountTooLarge')
    return
  }
  const parsed = AdvancedBudgetInputSchema.safeParse({
    name: name.value,
    scope: scope.value,
    period: period.value,
    limitMinor: limitMinor.value ?? 0,
    rollover: rollover.value,
    warningPercent: warningPercent.value ?? 0,
    categories: scope.value === 'categories' ? categories.value : [],
    store: scope.value === 'store' ? store.value : null,
    storeMatch: storeMatch.value,
  })
  if (!parsed.success) {
    error.value = errorFor(String(parsed.error.issues[0]?.path[0] ?? ''))
    return
  }
  saving.value = true
  error.value = null
  try {
    await api.saveAdvancedBudget(parsed.data, props.budget?.id)
    open.value = false
    emit('saved')
  } catch {
    error.value = t('account.form.error.save')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="budget ? t('account.form.editTitle') : t('account.form.createTitle')"
  >
    <template #body>
      <form id="advanced-budget-form" class="space-y-4" @submit.prevent="save">
        <UFormField :label="t('account.form.scope')">
          <URadioGroup
            v-model="scope"
            :items="scopeItems"
            value-key="value"
            orientation="horizontal"
          />
        </UFormField>

        <UFormField v-if="scope === 'categories'" :label="t('account.form.categories')">
          <USelectMenu
            v-model="categories"
            :items="categoryItems"
            value-key="value"
            multiple
            class="w-full"
            :search-input="false"
            :placeholder="t('account.form.categoriesPlaceholder')"
          />
        </UFormField>

        <UFormField
          v-if="scope === 'store'"
          :label="t('account.form.store')"
          :help="
            store
              ? storeMatch === 'exact'
                ? t('account.form.storeExactHint')
                : t('account.form.storeContainsHint')
              : undefined
          "
        >
          <USelectMenu
            :model-value="store || undefined"
            :items="storeItems"
            create-item
            class="w-full"
            icon="i-lucide-store"
            :placeholder="t('account.form.storePlaceholder')"
            :search-input="{ placeholder: t('account.form.storeSearch') }"
            @update:model-value="pickStore"
            @create="createStore"
          >
            <template #create-item-label="{ item }">
              {{ t('account.form.storeCreate', { name: item }) }}
            </template>
            <template #empty>{{ t('account.form.storeEmpty') }}</template>
          </USelectMenu>
        </UFormField>

        <UFormField :label="t('account.form.name')" :hint="t('account.form.nameOptional')">
          <UInput
            v-model="name"
            class="w-full"
            :maxlength="ADVANCED_BUDGET_NAME_MAX"
            :placeholder="namePlaceholder"
          />
        </UFormField>

        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('account.form.period')">
            <USelect v-model="period" :items="periodItems" value-key="value" class="w-full" />
          </UFormField>
          <UFormField :label="t('account.form.limit')">
            <MoneyInput v-model="limitMinor" :currency="currency" size="md" align="left" />
          </UFormField>
        </div>

        <UFormField :label="t('account.form.warning')">
          <UInputNumber v-model="warningPercent" :min="1" :max="100" class="w-32" />
        </UFormField>

        <USwitch v-model="rollover" :label="t('account.form.rollover')" />

        <p v-if="error" class="text-sm text-(--ui-error)">{{ error }}</p>
      </form>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="ghost" @click="open = false">
          {{ t('account.form.cancel') }}
        </UButton>
        <UButton type="submit" form="advanced-budget-form" :loading="saving">
          {{ t('account.form.save') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
