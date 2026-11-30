import { formatMoney, type BudgetAlert } from '@receipt-tracker/contracts'

function alertKey(alert: BudgetAlert) {
  return `${alert.budgetId}:${alert.period.from}:${alert.level}`
}

export function budgetAlertTitle(alert: BudgetAlert) {
  return t(alert.level === 'over' ? 'alerts.over' : 'alerts.warning', {
    name: budgetTitle(alert),
    percent: alert.percent,
  })
}

export function budgetAlertDetails(alert: BudgetAlert) {
  return t('alerts.details', {
    spent: formatMoney(alert.spentMinor, alert.currency),
    limit: formatMoney(alert.limitMinor, alert.currency),
    from: formatShortDate(alert.period.from),
    to: formatShortDate(alert.period.to),
  })
}

export function useBudgetAlerts() {
  const api = useApi()
  const toast = useToast()
  const alerts = useState<BudgetAlert[]>('budget-alerts', () => [])
  const toasted = useState<string[]>('budget-alerts-toasted', () => [])

  async function dismiss(alert: BudgetAlert) {
    alerts.value = alerts.value.filter((item) => alertKey(item) !== alertKey(alert))
    toast.remove(alertKey(alert))
    try {
      await api.dismissBudgetAlert({
        budgetId: alert.budgetId,
        periodFrom: alert.period.from,
        level: alert.level,
      })
    } catch {
      return
    }
  }

  async function dismissAll() {
    await Promise.all([...alerts.value].map((alert) => dismiss(alert)))
  }

  function showToasts() {
    for (const alert of alerts.value) {
      const key = alertKey(alert)
      if (toasted.value.includes(key)) continue
      toasted.value = [...toasted.value, key]
      toast.add({
        id: key,
        title: budgetAlertTitle(alert),
        description: budgetAlertDetails(alert),
        color: alert.level === 'over' ? 'error' : 'warning',
        icon: alert.level === 'over' ? 'i-lucide-circle-alert' : 'i-lucide-triangle-alert',
        duration: 0,
        actions: [
          {
            label: t('alerts.open'),
            color: 'neutral',
            variant: 'outline',
            to: '/account',
          },
        ],
        close: {
          onClick: () => {
            void dismiss(alert)
          },
        },
      })
    }
  }

  async function refresh() {
    try {
      alerts.value = (await api.listBudgetAlerts()).items
      showToasts()
    } catch {
      return
    }
  }

  return { alerts, refresh, dismiss, dismissAll }
}
