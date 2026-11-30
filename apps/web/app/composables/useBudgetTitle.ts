import type { AdvancedBudget } from '@receipt-tracker/contracts'

type TitledBudget = Pick<AdvancedBudget, 'name' | 'scope' | 'categories' | 'store'>

export function formatShortDate(iso: string) {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
}

export function budgetScopeTitle(budget: TitledBudget) {
  if (budget.scope === 'total') return t('account.budgets.scope.total')
  if (budget.scope === 'store') return t('account.budgets.storeText', { store: budget.store ?? '' })
  return budget.categories.map((slug) => t(`category.${slug}`)).join(', ')
}

export function budgetTitle(budget: TitledBudget) {
  return budget.name.trim() || budgetScopeTitle(budget)
}
