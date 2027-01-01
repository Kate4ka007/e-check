import { describe, expect, it } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { formatMoney, type AdvancedBudgetProgress } from '@receipt-tracker/contracts'
import AuthScreen from '~/components/AuthScreen.vue'
import FieldRow from '~/components/FieldRow.vue'
import MoneyInput from '~/components/MoneyInput.vue'
import ReceiptField from '~/components/ReceiptField.vue'
import ReceiptSumCheck from '~/components/ReceiptSumCheck.vue'
import AdvancedBudgetCard from '~/components/AdvancedBudgetCard.vue'
import ReceiptItemsEditor from '~/components/ReceiptItemsEditor.vue'

describe('FieldRow', () => {
  it('renders the label, slot and hint', async () => {
    const wrapper = await mountSuspended(FieldRow, {
      props: { label: 'Магазин', hint: 'Как на чеке' },
      slots: { default: () => 'Евроопт' },
    })
    expect(wrapper.text()).toContain('Магазин')
    expect(wrapper.text()).toContain('Евроопт')
    expect(wrapper.text()).toContain('Как на чеке')
  })

  it('marks low confidence and ignores the user source in that case', async () => {
    const wrapper = await mountSuspended(FieldRow, {
      props: { label: 'Дата', confidence: 'LOW', source: 'USER' },
    })
    expect(wrapper.find('[title="' + t('receipt.confidence.low') + '"]').exists()).toBe(true)
    expect(wrapper.find('[title="' + t('receipt.source.USER') + '"]').exists()).toBe(false)
    expect(wrapper.html()).toContain('ring-(--ui-warning)/30')
  })

  it('marks a field edited by the user', async () => {
    const wrapper = await mountSuspended(FieldRow, {
      props: { label: 'Дата', confidence: 'HIGH', source: 'USER' },
    })
    expect(wrapper.find('[title="' + t('receipt.source.USER') + '"]').exists()).toBe(true)
  })
})

describe('ReceiptField', () => {
  it('renders the label, icon and slot', async () => {
    const wrapper = await mountSuspended(ReceiptField, {
      props: { label: 'Итого', icon: 'i-lucide-sigma' },
      slots: { default: () => '10,00' },
    })
    expect(wrapper.text()).toContain('Итого')
    expect(wrapper.text()).toContain('10,00')
  })

  it('applies the muted style', async () => {
    const wrapper = await mountSuspended(ReceiptField, {
      props: { label: 'Скидки', icon: 'i-lucide-tag', muted: true },
    })
    expect(wrapper.find('.receipt-field-muted').exists()).toBe(true)
  })
})

describe('ReceiptSumCheck', () => {
  const validation = { itemsSumMinor: 1000, matchesTotal: true, differenceMinor: 0 }

  it('shows that the items match the total', async () => {
    const wrapper = await mountSuspended(ReceiptSumCheck, {
      props: { validation, totalMinor: 1000, currency: 'BYN' },
    })
    expect(wrapper.text()).toContain(t('receipt.sum.matches'))
    expect(wrapper.text()).toContain(formatMoney(1000, 'BYN'))
    expect(wrapper.text()).not.toContain(t('receipt.sum.difference'))
  })

  it('shows the missing total state without amounts', async () => {
    const wrapper = await mountSuspended(ReceiptSumCheck, {
      props: { validation, totalMinor: null, currency: 'BYN' },
    })
    expect(wrapper.text()).toContain(t('receipt.sum.noTotal'))
    expect(wrapper.text()).not.toContain(t('receipt.sum.itemsLabel'))
  })

  it('shows the difference and hint on a mismatch', async () => {
    const wrapper = await mountSuspended(ReceiptSumCheck, {
      props: {
        validation: { itemsSumMinor: 1200, matchesTotal: false, differenceMinor: 200 },
        totalMinor: 1000,
        currency: 'BYN',
      },
    })
    expect(wrapper.text()).toContain(t('receipt.sum.mismatch'))
    expect(wrapper.text()).toContain(formatMoney(200, 'BYN'))
    expect(wrapper.text()).toContain(t('receipt.sum.mismatchHint'))
  })
})

describe('MoneyInput', () => {
  it('shows the formatted model value', async () => {
    const wrapper = await mountSuspended(MoneyInput, {
      props: { modelValue: 1234, currency: 'BYN' },
    })
    expect(wrapper.find('input').element.value).toBe('12.34')
  })

  it('emits minor units after blur', async () => {
    const wrapper = await mountSuspended(MoneyInput, {
      props: { modelValue: null, currency: 'BYN' },
    })
    const input = wrapper.find('input')
    await input.trigger('focus')
    await input.setValue('12,50')
    await input.trigger('blur')
    expect(wrapper.emitted('update:modelValue')).toEqual([[1250]])
  })

  it('emits null when the field is cleared', async () => {
    const wrapper = await mountSuspended(MoneyInput, {
      props: { modelValue: 500, currency: 'BYN' },
    })
    const input = wrapper.find('input')
    await input.trigger('focus')
    await input.setValue('   ')
    await input.trigger('blur')
    expect(wrapper.emitted('update:modelValue')).toEqual([[null]])
  })

  it('restores the last valid value when the input cannot be parsed', async () => {
    const wrapper = await mountSuspended(MoneyInput, {
      props: { modelValue: 500, currency: 'BYN' },
    })
    const input = wrapper.find('input')
    await input.trigger('focus')
    await input.setValue('abc')
    await input.trigger('blur')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(input.element.value).toBe('5.00')
  })

  it('disables the input', async () => {
    const wrapper = await mountSuspended(MoneyInput, {
      props: { modelValue: 100, currency: 'BYN', disabled: true, placeholder: '0.00' },
    })
    const input = wrapper.find('input')
    expect(input.attributes('disabled')).toBeDefined()
    expect(input.attributes('placeholder')).toBe('0.00')
  })
})

describe('AuthScreen', () => {
  it('renders the title, subtitle and slots', async () => {
    const wrapper = await mountSuspended(AuthScreen, {
      props: { title: 'Вход', subtitle: 'Введите почту' },
      slots: {
        default: () => 'форма',
        links: () => 'ссылки',
      },
    })
    expect(wrapper.find('h1').text()).toBe('Вход')
    expect(wrapper.text()).toContain('Введите почту')
    expect(wrapper.text()).toContain('форма')
    expect(wrapper.text()).toContain('ссылки')
    expect(wrapper.find('[role="separator"]').exists()).toBe(true)
  })
})

describe('AdvancedBudgetCard', () => {
  const item: AdvancedBudgetProgress = {
    budget: {
      id: 'b1',
      name: 'Продукты',
      scope: 'categories',
      period: 'month',
      limitMinor: 10000,
      currency: 'BYN',
      rollover: false,
      warningPercent: 80,
      categories: ['groceries'],
      store: null,
      storeMatch: 'contains',
    },
    period: { from: '2026-03-01', to: '2026-03-31' },
    spentMinor: 4000,
    rolloverMinor: 0,
    effectiveLimitMinor: 10000,
    matchesPeriod: true,
  }

  it('shows the remaining amount', async () => {
    const wrapper = await mountSuspended(AdvancedBudgetCard, { props: { item } })
    expect(wrapper.text()).toContain('Продукты')
    expect(wrapper.text()).toContain(
      t('account.budgets.left', { amount: formatMoney(6000, 'BYN') }),
    )
    expect(wrapper.text()).toContain('01.03.2026')
  })

  it('shows the exceeded amount in compact mode', async () => {
    const wrapper = await mountSuspended(AdvancedBudgetCard, {
      props: { item: { ...item, spentMinor: 12500 }, compact: true },
    })
    expect(wrapper.text()).toContain(
      t('account.budgets.over', { amount: formatMoney(2500, 'BYN') }),
    )
  })

  it('renders the actions slot', async () => {
    const wrapper = await mountSuspended(AdvancedBudgetCard, {
      props: { item },
      slots: { actions: () => 'действия' },
    })
    expect(wrapper.text()).toContain('действия')
  })
})

describe('ReceiptItemsEditor', () => {
  it('shows the empty state', async () => {
    const wrapper = await mountSuspended(ReceiptItemsEditor, {
      props: { currency: 'BYN', modelValue: [] },
    })
    expect(wrapper.text()).toContain(t('receipt.items.empty'))
  })

  it('adds an item when the add button is clicked', async () => {
    const wrapper = await mountSuspended(ReceiptItemsEditor, {
      props: { currency: 'BYN', modelValue: [] },
    })
    const button = wrapper
      .findAll('button')
      .find((node) => node.text().includes(t('receipt.items.add')))
    expect(button).toBeDefined()
    await button!.trigger('click')
    const emitted = wrapper.emitted('update:modelValue')
    expect(emitted).toHaveLength(1)
    const next = emitted![0]![0] as Array<{ lineType: string; name: string; quantity: string }>
    expect(next).toHaveLength(1)
    expect(next[0]).toMatchObject({ lineType: 'ITEM', name: '', quantity: '1' })
  })
})
