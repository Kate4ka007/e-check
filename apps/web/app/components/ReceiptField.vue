<script setup lang="ts">
import type { ConfidenceLevel, FieldSource } from '@receipt-tracker/contracts'

defineProps<{
  label: string
  icon: string
  confidence?: ConfidenceLevel | null
  source?: FieldSource | undefined
  muted?: boolean
}>()

const { t } = useT()
</script>

<template>
  <div class="min-w-0 space-y-1">
    <label class="flex items-center gap-1.5 text-xs text-(--ui-text-muted)">
      <UIcon :name="icon" class="size-3.5 shrink-0 text-(--ui-text-dimmed)" />
      <span>{{ label }}</span>
      <UIcon
        v-if="confidence === 'LOW'"
        name="i-lucide-circle-alert"
        class="size-3.5 text-(--ui-warning)"
        :title="t('receipt.confidence.low')"
      />
      <UIcon
        v-else-if="source === 'USER'"
        name="i-lucide-user-round-check"
        class="size-3.5 text-(--ui-text-dimmed)"
        :title="t('receipt.source.USER')"
      />
    </label>

    <div
      class="min-w-0"
      :class="[
        confidence === 'LOW' ? 'rounded-md ring-2 ring-(--ui-warning)/30' : '',
        muted ? 'receipt-field-muted' : '',
      ]"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.receipt-field-muted :deep([data-slot='base']) {
  width: 100%;
  background-color: color-mix(in srgb, var(--ui-bg-elevated) 80%, var(--ui-bg));
}
</style>
