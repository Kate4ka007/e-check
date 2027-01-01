import { expect, test } from '@playwright/test'
import { registerUser } from './helpers.js'

test('displays account profile and persists budget view preference', async ({ page }) => {
  const { email } = await registerUser(page)

  await page.goto('/account')
  await expect(page.getByRole('heading', { name: 'Личный кабинет' })).toBeVisible()
  await expect(page.getByText(`${email} · основная валюта BYN`)).toBeVisible()
  await expect(page.getByText('Лимитов пока нет.')).toBeVisible()

  const detailedRadio = page.getByRole('radio', { name: /Подробный/ })
  await detailedRadio.click()
  await expect(detailedRadio).toBeChecked()

  await page.reload()
  await expect(page.getByRole('radio', { name: /Подробный/ })).toBeChecked()
})

test('creates, edits, and deletes a budget on account page', async ({ page }) => {
  await registerUser(page)

  await page.goto('/account')
  await page.getByRole('button', { name: 'Добавить лимит' }).first().click()
  await expect(page.getByRole('heading', { name: 'Новый лимит' })).toBeVisible()

  await page.getByRole('radio', { name: 'Все расходы' }).click()
  await page.getByLabel('Название').fill('Ежемесячный')
  const limitInput = page.getByRole('textbox', { name: 'Лимит за период' })
  await limitInput.fill('200')
  await limitInput.blur()

  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByText('Ежемесячный')).toBeVisible()
  await expect(page.getByText(/200[,.]00/).first()).toBeVisible()

  await page.getByRole('button', { name: 'Изменить' }).click()
  await expect(page.getByRole('heading', { name: 'Изменить лимит' })).toBeVisible()
  await page.getByLabel('Название').fill('Общий лимит')
  const editLimitInput = page.getByRole('textbox', { name: 'Лимит за период' })
  await editLimitInput.fill('300')
  await editLimitInput.blur()
  await page.getByRole('button', { name: 'Сохранить' }).click()

  await expect(page.getByText('Общий лимит')).toBeVisible()
  await expect(page.getByText(/300[,.]00/).first()).toBeVisible()

  await page.getByRole('button', { name: 'Удалить' }).click()
  await expect(page.getByRole('heading', { name: 'Удалить лимит?' })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click()

  await expect(page.getByText('Лимитов пока нет.')).toBeVisible()
})

test('validates budget form and shows error on save failure', async ({ page }) => {
  await registerUser(page)

  await page.goto('/account')
  await page.getByRole('button', { name: 'Добавить лимит' }).first().click()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByText('Укажите лимит больше нуля.')).toBeVisible()

  const limitInput = page.getByRole('textbox', { name: 'Лимит за период' })
  await limitInput.fill('100')
  await limitInput.blur()
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByText('Выберите хотя бы одну категорию.')).toBeVisible()

  await page.route('**/api/v1/budgets/advanced', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'boom' }),
      })
      return
    }
    await route.continue()
  })

  await page.getByRole('radio', { name: 'Все расходы' }).click()
  await page.getByRole('button', { name: 'Сохранить' }).click()

  await expect(page.getByText('Не удалось сохранить лимит.')).toBeVisible()
})
