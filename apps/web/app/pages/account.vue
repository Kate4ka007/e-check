<script setup lang="ts">
import {
  BUDGET_VIEWS,
  type AdvancedBudget,
  type AdvancedBudgetList,
  type BudgetView,
} from '@receipt-tracker/contracts'

const { t } = useT()
const api = useApi()
const auth = useAuthStore()
const budgetAlerts = useBudgetAlerts()
const budgetView = useBudgetView()
const viewError = ref(false)

const viewItems = computed(() =>
  BUDGET_VIEWS.map((value) => ({
    value,
    label: t(`account.view.${value}`),
    description: t(`account.view.${value}Hint`),
  })),
)

async function changeView(value: BudgetView) {
  viewError.value = !(await budgetView.save(value))
}

const list = ref<AdvancedBudgetList | null>(null)
const stores = ref<string[]>([])
const status = ref<'pending' | 'ready' | 'error'>('pending')
const editorOpen = ref(false)
const editing = ref<AdvancedBudget | null>(null)
const removing = ref<AdvancedBudget | null>(null)
const removeError = ref<string | null>(null)

const currency = computed(() => list.value?.currency ?? auth.user?.baseCurrency ?? 'BYN')

const confirmOpen = computed({
  get: () => removing.value !== null,
  set: (value: boolean) => {
    if (!value) removing.value = null
  },
})

async function load() {
  status.value = 'pending'
  try {
    const [budgets, known] = await Promise.all([api.listAdvancedBudgets(), api.listKnownStores()])
    list.value = budgets
    stores.value = known.items.map((item) => item.name)
    status.value = 'ready'
    void budgetAlerts.refresh()
  } catch {
    status.value = 'error'
  }
}

onMounted(() => {
  void load()
  void budgetView.load()
})

function startCreate() {
  editing.value = null
  editorOpen.value = true
}

function startEdit(budget: AdvancedBudget) {
  editing.value = budget
  editorOpen.value = true
}

function askRemove(budget: AdvancedBudget) {
  removeError.value = null
  removing.value = budget
}

async function confirmRemove() {
  const budget = removing.value
  if (!budget) return
  removing.value = null
  try {
    await api.deleteAdvancedBudget(budget.id)
    await load()
  } catch {
    removeError.value = t('account.budgets.removeError')
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-3xl px-4 py-6">
    <h1 class="text-lg font-semibold text-(--ui-text-highlighted) sm:text-xl">
      {{ t('account.title') }}
    </h1>
    <p v-if="auth.user" class="mt-1 text-sm text-(--ui-text-muted)">
      {{
        t('account.profile', {
          email: auth.user.email,
          currency: auth.user.baseCurrency,
          timezone: auth.user.timezone,
        })
      }}
    </p>

    <section class="mt-8" :aria-label="t('account.budgets.title')">
      <div class="mb-1 flex items-center justify-between gap-3">
        <h2 class="text-sm font-semibold text-(--ui-text-highlighted)">
          {{ t('account.budgets.title') }}
        </h2>
        <UButton
          v-if="status === 'ready'"
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-lucide-plus"
          @click="startCreate"
        >
          {{ t('account.budgets.add') }}
        </UButton>
      </div>
      <p class="mb-4 text-xs text-(--ui-text-muted)">{{ t('account.budgets.hint') }}</p>

      <UFormField
        v-if="budgetView.view.value"
        class="mb-5"
        :label="t('account.view.label')"
        :error="viewError ? t('account.view.saveError') : undefined"
      >
        <URadioGroup
          :model-value="budgetView.view.value"
          :items="viewItems"
          value-key="value"
          orientation="horizontal"
          variant="card"
          size="sm"
          @update:model-value="changeView($event as BudgetView)"
        />
      </UFormField>

      <div v-if="status === 'pending'" class="py-12 text-center">
        <UIcon name="i-lucide-loader-circle" class="size-6 animate-spin text-(--ui-text-muted)" />
      </div>

      <div
        v-else-if="status === 'error'"
        class="rounded-lg border border-(--ui-border) px-6 py-10 text-center"
      >
        <p class="text-sm text-(--ui-text-muted)">{{ t('account.budgets.loadError') }}</p>
        <UButton class="mt-4" color="neutral" variant="soft" @click="load">
          {{ t('account.budgets.retry') }}
        </UButton>
      </div>

      <template v-else-if="list">
        <div
          v-if="!list.items.length"
          class="rounded-lg border border-dashed border-(--ui-border) px-6 py-10 text-center"
        >
          <p class="text-sm text-(--ui-text-muted)">{{ t('account.budgets.empty') }}</p>
          <UButton class="mt-4" icon="i-lucide-plus" @click="startCreate">
            {{ t('account.budgets.add') }}
          </UButton>
        </div>

        <ul v-else class="space-y-3">
          <li v-for="item in list.items" :key="item.budget.id">
            <AdvancedBudgetCard :item="item">
              <template #actions>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-pencil"
                  :aria-label="t('account.budgets.edit')"
                  @click="startEdit(item.budget)"
                />
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-trash-2"
                  :aria-label="t('account.budgets.remove')"
                  @click="askRemove(item.budget)"
                />
              </template>
            </AdvancedBudgetCard>
          </li>
        </ul>

        <p v-if="removeError" class="mt-2 text-xs text-(--ui-error)">{{ removeError }}</p>
      </template>
    </section>

    <AdvancedBudgetEditor
      v-model:open="editorOpen"
      :budget="editing"
      :currency="currency"
      :stores="stores"
      @saved="load"
    />

    <UModal
      v-model:open="confirmOpen"
      :title="t('account.budgets.removeTitle')"
      :description="
        removing ? t('account.budgets.removeText', { name: budgetTitle(removing) }) : undefined
      "
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="confirmOpen = false">
            {{ t('account.form.cancel') }}
          </UButton>
          <UButton color="error" icon="i-lucide-trash-2" @click="confirmRemove">
            {{ t('analytics.budgets.removeConfirm') }}
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
