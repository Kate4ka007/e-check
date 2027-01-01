import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { registerUser } from './helpers.js'

const receiptImage = join(import.meta.dirname, 'fixtures', 'receipt.jpg')

test('shows confirmed receipt in analytics and filters by period presets and custom dates', async ({
  page,
}) => {
  await registerUser(page)

  await page.goto('/receipts/new')
  await page.locator('input[type="file"]').first().setInputFiles(receiptImage)
  await page.getByRole('button', { name: 'Загрузить' }).click()
  await page.waitForURL(/\/receipts\/[0-9a-f-]+$/, { timeout: 90_000 })

  await page.getByRole('button', { name: 'Подтвердить' }).click()
  await expect(page.getByText('Подтверждён')).toBeVisible()

  await page.goto('/analytics?from=2026-01-01&to=2026-01-31')
  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()
  await expect(page.getByText('Чеков: 1')).toBeVisible()
  await expect(page.getByText(/5[,.]70/).first()).toBeVisible()
  await expect(page.getByText('Продукты').first()).toBeVisible()

  await page.getByRole('combobox', { name: 'Период' }).click()
  await page.getByRole('option', { name: 'Этот месяц' }).click()
  await expect(
    page.getByText(
      'Это пример, не ваши чеки. После первого подтверждённого чека здесь будут настоящие суммы.',
    ),
  ).toBeVisible()

  await page.getByRole('combobox', { name: 'Период' }).click()
  await page.getByRole('option', { name: 'Свои даты' }).click()
  await page.getByLabel('С', { exact: true }).fill('2026-02-20')
  await page.getByLabel('По', { exact: true }).fill('2026-02-10')
  await expect(page.getByText('Дата начала позже даты окончания.')).toBeVisible()
})

test('shows error state and recovers on retry when analytics fails', async ({ page }) => {
  await registerUser(page)

  let failOnce = true
  await page.route('**/api/v1/analytics/overview*', async (route) => {
    if (failOnce) {
      failOnce = false
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'INTERNAL_ERROR', message: 'boom' }),
      })
      return
    }
    await route.continue()
  })

  await page.goto('/analytics')
  await expect(page.getByText('Не удалось загрузить аналитику.')).toBeVisible()

  await page.getByRole('button', { name: 'Повторить' }).click()
  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()
  await expect(page.getByText('Не удалось загрузить аналитику.')).toBeHidden()
})

test('renders public demo page without authentication', async ({ page }) => {
  await page.goto('/demo')
  await expect(page.getByPlaceholder('Название как на чеке')).toBeVisible()
})
