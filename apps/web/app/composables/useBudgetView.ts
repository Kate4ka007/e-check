import type { BudgetView } from '@receipt-tracker/contracts'

export function useBudgetView() {
  const api = useApi()
  const view = useState<BudgetView | null>('budget-view', () => null)

  async function load() {
    try {
      view.value = (await api.getBudgetSettings()).view
    } catch {
      view.value = view.value ?? 'compact'
    }
  }

  async function save(next: BudgetView) {
    const previous = view.value
    view.value = next
    try {
      view.value = (await api.saveBudgetSettings({ view: next })).view
      return true
    } catch {
      view.value = previous
      return false
    }
  }

  return { view, load, save }
}
