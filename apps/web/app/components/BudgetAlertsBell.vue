<script setup lang="ts">
const { t } = useT()
const auth = useAuthStore()
const route = useRoute()
const { alerts, refresh, dismiss, dismissAll } = useBudgetAlerts()

watch(
  () => [auth.user?.id, route.path] as const,
  ([userId]) => {
    if (userId) void refresh()
  },
  { immediate: true },
)
</script>

<template>
  <UPopover>
    <UChip :show="alerts.length > 0" :text="alerts.length" size="3xl" color="error" inset>
      <UButton
        color="neutral"
        variant="ghost"
        size="sm"
        icon="i-lucide-bell"
        :aria-label="t('alerts.title')"
      />
    </UChip>

    <template #content>
      <div class="w-80 p-3">
        <div class="mb-2 flex items-center justify-between gap-2">
          <p class="text-sm font-semibold text-(--ui-text-highlighted)">{{ t('alerts.title') }}</p>
          <UButton
            v-if="alerts.length > 1"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="dismissAll"
          >
            {{ t('alerts.dismissAll') }}
          </UButton>
        </div>
        <p v-if="!alerts.length" class="text-sm text-(--ui-text-muted)">{{ t('alerts.empty') }}</p>
        <ul v-else class="space-y-2">
          <li
            v-for="alert in alerts"
            :key="`${alert.budgetId}:${alert.period.from}:${alert.level}`"
            class="flex items-start gap-2 rounded-md border border-(--ui-border) p-2"
          >
            <UIcon
              :name="alert.level === 'over' ? 'i-lucide-circle-alert' : 'i-lucide-triangle-alert'"
              class="mt-0.5 size-4 shrink-0"
              :class="alert.level === 'over' ? 'text-(--ui-error)' : 'text-(--ui-warning)'"
            />
            <div class="min-w-0 flex-1">
              <p class="text-sm text-(--ui-text-highlighted)">{{ budgetAlertTitle(alert) }}</p>
              <p class="tabular text-xs text-(--ui-text-muted)">{{ budgetAlertDetails(alert) }}</p>
            </div>
            <UButton
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-lucide-x"
              :aria-label="t('alerts.dismiss')"
              @click="dismiss(alert)"
            />
          </li>
        </ul>
        <UButton
          class="mt-3"
          block
          size="xs"
          color="neutral"
          variant="soft"
          to="/account"
          icon="i-lucide-wallet"
        >
          {{ t('alerts.open') }}
        </UButton>
      </div>
    </template>
  </UPopover>
</template>
