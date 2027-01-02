<script setup lang="ts">
const { t } = useT()
const auth = useAuthStore()
const route = useRoute()
</script>

<template>
  <div
    class="flex min-h-screen w-full min-w-0 flex-col overflow-x-clip bg-(--ui-bg) text-(--ui-text)"
  >
    <header class="w-full shrink-0 border-b border-(--ui-border)">
      <div
        class="mx-auto flex min-w-0 max-w-5xl items-center justify-between gap-2 px-4 py-3 max-sm:gap-1 max-sm:px-2"
      >
        <NuxtLink
          to="/receipts"
          class="flex min-w-0 items-center gap-2 font-semibold text-(--ui-text-highlighted) max-sm:gap-1"
        >
          <UIcon name="i-lucide-receipt-text" class="size-5 shrink-0 text-(--ui-primary)" />
          <span class="truncate">{{ t('app.title') }}</span>
        </NuxtLink>

        <nav
          v-if="auth.user"
          class="flex min-w-0 items-center gap-1 sm:gap-2 max-sm:shrink-0 max-sm:gap-0"
        >
          <NuxtLink
            to="/receipts"
            class="rounded-md px-2 py-1 text-sm max-sm:px-1"
            :class="
              route.path.startsWith('/receipts')
                ? 'font-medium text-(--ui-text-highlighted)'
                : 'text-(--ui-text-muted)'
            "
          >
            {{ t('nav.receipts') }}
          </NuxtLink>
          <NuxtLink
            to="/analytics"
            class="rounded-md px-2 py-1 text-sm max-sm:px-1"
            :class="
              route.path.startsWith('/analytics')
                ? 'font-medium text-(--ui-text-highlighted)'
                : 'text-(--ui-text-muted)'
            "
          >
            {{ t('nav.analytics') }}
          </NuxtLink>
        </nav>

        <div class="flex shrink-0 items-center gap-1 max-sm:gap-0">
          <UButton
            v-if="auth.user"
            to="/receipts/new"
            color="primary"
            variant="soft"
            size="sm"
            icon="i-lucide-plus"
            :aria-label="t('nav.add')"
            class="max-sm:px-1.5"
          >
            <span class="hidden sm:inline">{{ t('nav.add') }}</span>
          </UButton>
          <NuxtLink
            v-if="auth.user"
            to="/account"
            class="hidden w-96 shrink-0 truncate rounded-md px-1 text-xs hover:text-(--ui-text-highlighted) sm:block"
            :class="
              route.path.startsWith('/account')
                ? 'font-medium text-(--ui-text-highlighted)'
                : 'text-(--ui-text-dimmed)'
            "
            :title="t('nav.account')"
          >
            {{ auth.user.email }}
          </NuxtLink>
          <UButton
            v-if="auth.user"
            to="/account"
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-user-round"
            class="sm:hidden"
            :aria-label="t('nav.account')"
          />
          <BudgetAlertsBell v-if="auth.user" />
          <UButton
            v-if="auth.user"
            color="neutral"
            variant="ghost"
            size="sm"
            icon="i-lucide-log-out"
            :aria-label="t('auth.action.logout')"
            class="max-sm:px-1.5"
            @click="auth.logout()"
          >
            <span class="hidden sm:inline">{{ t('auth.action.logout') }}</span>
          </UButton>
          <UColorModeButton />
        </div>
      </div>
    </header>

    <main class="w-full min-w-0 flex-1">
      <slot />
    </main>
  </div>
</template>
