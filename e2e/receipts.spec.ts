import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { registerUser } from './helpers.js'

const receiptImage = join(import.meta.dirname, 'fixtures', 'receipt.jpg')

test('shows empty state on receipts list for new user', async ({ page }) => {
  await registerUser(page)

  await expect(page.getByText('Пока нет чеков')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ввести чек без фото' })).toBeVisible()
})

test('creates a manual receipt without photo, edits fields and confirms', async ({ page }) => {
  await registerUser(page)

  await page.goto('/receipts/new')
  await page.getByRole('button', { name: 'Ввести чек без фото' }).click()
  await page.waitForURL(/\/receipts\/[0-9a-f-]+$/)

  await expect(page.getByText('Ручной ввод. Заполните то, что есть на чеке.')).toBeVisible()

  await page.getByPlaceholder('Название как на чеке').fill('Евроопт')
  await page.locator('input[type="date"]').fill('2026-02-10')

  await page.getByRole('button', { name: 'Добавить позицию' }).click()
  await page.getByRole('textbox', { name: 'Новая позиция' }).first().fill('Яблоки')

  const totalInput = page.locator('[data-tour="fields"] input[inputmode="decimal"]').last()
  await totalInput.fill('12.50')
  await totalInput.blur()

  await page.getByPlaceholder('Для чего эта покупка, если нужно помнить').fill('К ужину')

  await page.getByRole('button', { name: 'Подтвердить' }).click()
  await expect(page.getByText('Подтверждён')).toBeVisible()

  await page.goto('/receipts')
  const receiptLink = page.getByRole('link', { name: /Евроопт/ })
  await expect(receiptLink).toBeVisible()
  await expect(receiptLink).toContainText(/12[,.]50/)
})

test('discards unsaved receipt edits', async ({ page }) => {
  await registerUser(page)

  await page.goto('/receipts/new')
  await page.getByRole('button', { name: 'Ввести чек без фото' }).click()
  await page.waitForURL(/\/receipts\/[0-9a-f-]+$/)

  const merchantInput = page.getByPlaceholder('Название как на чеке')
  await merchantInput.fill('Временный магазин')
  await expect(page.getByRole('button', { name: 'Отменить правки' })).toBeVisible()

  await page.getByRole('button', { name: 'Отменить правки' }).click()
  await expect(merchantInput).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Отменить правки' })).toBeHidden()
})

test('shows error states for nonexistent receipt and upload failure', async ({ page }) => {
  await registerUser(page)

  await page.goto('/receipts/00000000-0000-4000-8000-000000000000')
  await expect(page.getByText('Чек не найден')).toBeVisible()

  await page.route('**/api/v1/receipts/upload', async (route) => {
    await route.fulfill({
      status: 413,
      contentType: 'application/json',
      body: JSON.stringify({
        code: 'RECEIPT_FILE_TOO_LARGE',
        message: 'File too large',
      }),
    })
  })

  await page.goto('/receipts/new')
  await page.locator('input[type="file"]').first().setInputFiles(receiptImage)
  await page.getByRole('button', { name: 'Загрузить' }).click()

  await expect(page.getByText('Файл слишком большой')).toBeVisible()
})

test('completes receipt upload and review flow on mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerUser(page)

  await expect(page.getByRole('link', { name: 'Личный кабинет' })).toBeVisible()

  await page.goto('/receipts/new')
  await page.locator('input[type="file"]').first().setInputFiles(receiptImage)
  await page.getByRole('button', { name: 'Загрузить' }).click()

  await page.waitForURL(/\/receipts\/[0-9a-f-]+$/, { timeout: 90_000 })
  await expect(page.getByPlaceholder('Название как на чеке')).toHaveValue('Mock Store')

  const hideImageButton = page.getByRole('button', { name: 'Скрыть чек' })
  await expect(hideImageButton).toBeVisible()
  await hideImageButton.click()
  await expect(page.getByRole('button', { name: 'Показать чек' })).toBeVisible()

  await page.getByRole('button', { name: 'Подтвердить' }).click()
  await expect(page.getByText('Подтверждён')).toBeVisible()

  await page.goto('/receipts')
  await expect(page.getByRole('link', { name: /Mock Store/ })).toBeVisible()
})
