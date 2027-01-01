import { describe, expect, it } from 'vitest'
import { ru } from '~/i18n/ru'
import { messageKeyForError, parseApiErrorBody } from '~/utils/apiErrors'
import { CATEGORY_APPEARANCE, categoryAppearance } from '~/utils/categoryAppearance'
import { CURRENCY_CODES, currencyOptions } from '~/utils/currencyOptions'
import { budgetScopeTitle, budgetTitle, formatShortDate } from '~/composables/useBudgetTitle'

describe('t', () => {
  it('returns the Russian text for a known key', () => {
    expect(t('receipt.sum.matches')).toBe(ru['receipt.sum.matches'])
  })

  it('returns an unknown key unchanged', () => {
    expect(t('missing.key')).toBe('missing.key')
  })

  it('replaces placeholders and keeps unknown placeholders', () => {
    expect(t('account.budgets.left', { amount: '5,00 BYN' })).toBe('Осталось 5,00 BYN')
    expect(t('account.budgets.left', { other: 1 })).toBe('Осталось {amount}')
  })
})

describe('apiErrors', () => {
  it('maps known error codes to translation keys', () => {
    expect(messageKeyForError('AUTH_INVALID_CREDENTIALS')).toBe('auth.error.invalidCredentials')
    expect(messageKeyForError('VALIDATION_FAILED')).toBe('auth.error.validationFailed')
  })

  it('falls back to the internal error key', () => {
    expect(messageKeyForError('NOT_FOUND')).toBe('auth.error.internal')
  })

  it('parses an API error body and rejects other payloads', () => {
    const body = { code: 'AUTH_EMAIL_TAKEN', message: 'taken' }
    expect(parseApiErrorBody(body)).toEqual(body)
    expect(parseApiErrorBody(null)).toBeNull()
    expect(parseApiErrorBody('error')).toBeNull()
    expect(parseApiErrorBody({ code: 'AUTH_EMAIL_TAKEN' })).toBeNull()
  })
})

describe('categoryAppearance', () => {
  it('returns the appearance of a known category', () => {
    expect(categoryAppearance('groceries')).toBe(CATEGORY_APPEARANCE.groceries)
  })

  it('falls back to other for empty or unknown categories', () => {
    expect(categoryAppearance(null)).toBe(CATEGORY_APPEARANCE.other)
    expect(categoryAppearance(undefined)).toBe(CATEGORY_APPEARANCE.other)
    expect(categoryAppearance('unknown')).toBe(CATEGORY_APPEARANCE.other)
  })
})

describe('currencyOptions', () => {
  it('lists each currency code as label and value', () => {
    expect(currencyOptions).toEqual(CURRENCY_CODES.map((code) => ({ label: code, value: code })))
    expect(CURRENCY_CODES).toContain('BYN')
  })
})

describe('budget titles', () => {
  it('formats an ISO date as day.month.year', () => {
    expect(formatShortDate('2026-03-05')).toBe('05.03.2026')
  })

  it('uses the trimmed name when the budget has one', () => {
    expect(budgetTitle({ name: '  Еда  ', scope: 'total', categories: [], store: null })).toBe(
      'Еда',
    )
  })

  it('falls back to the scope title for a blank name', () => {
    expect(budgetTitle({ name: '   ', scope: 'total', categories: [], store: null })).toBe(
      t('account.budgets.scope.total'),
    )
    expect(budgetScopeTitle({ name: '', scope: 'store', categories: [], store: 'Евроопт' })).toBe(
      t('account.budgets.storeText', { store: 'Евроопт' }),
    )
    expect(
      budgetScopeTitle({
        name: '',
        scope: 'categories',
        categories: ['groceries', 'transport'],
        store: null,
      }),
    ).toBe(`${t('category.groceries')}, ${t('category.transport')}`)
  })
})
