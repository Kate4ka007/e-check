import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { ReceiptListItem, ReceiptListResponse } from '../packages/contracts/src/receipt.js'
import { registerUser } from './helpers.js'

const corsHeaders = {
  'Access-Control-Allow-Origin': 'http://localhost:3000',
  'Access-Control-Allow-Credentials': 'true',
}

function listItem(index: number): ReceiptListItem {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    purchasedAt: '2026-01-10',
    currency: 'BYN',
    totalMinor: 1000,
    status: 'CONFIRMED',
    processingStatus: 'COMPLETED',
    confidence: 'HIGH',
    thumbnailUrl: null,
    merchant: { id: `merchant-${index}`, name: `Магазин ${index}` },
    itemCount: 1,
  }
}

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

test('loads the second page on scroll and retries a failed page on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerUser(page)

  const cursors: (string | null)[] = []
  let failNext = true
  let releaseSecond!: () => void
  const secondGate = new Promise<void>((resolve) => {
    releaseSecond = resolve
  })

  await page.route(
    (url) => url.pathname === '/api/v1/receipts',
    async (route) => {
      const cursor = new URL(route.request().url()).searchParams.get('cursor')
      cursors.push(cursor)
      if (!cursor) {
        const body: ReceiptListResponse = {
          items: Array.from({ length: 12 }, (_, index) => listItem(index + 1)),
          nextCursor: 'second_page',
          hasMore: true,
        }
        await route.fulfill({ json: body, headers: corsHeaders })
        return
      }
      if (failNext) {
        failNext = false
        await route.fulfill({
          status: 500,
          json: { code: 'INTERNAL_ERROR', message: 'Error' },
          headers: corsHeaders,
        })
        return
      }
      await secondGate
      const body: ReceiptListResponse = {
        items: [listItem(13), listItem(14)],
        nextCursor: null,
        hasMore: false,
      }
      await route.fulfill({ json: body, headers: corsHeaders })
    },
  )

  await page.goto('/receipts')
  const rows = page.locator('main ul > li')
  await expect(rows).toHaveCount(12)
  expect(cursors).toEqual([null])

  await rows.last().scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 2000)
  await expect(
    page.getByRole('alert').filter({ hasText: 'Не удалось загрузить чеки.' }),
  ).toBeVisible()
  await expect(rows).toHaveCount(12)

  await page.getByRole('button', { name: 'Повторить', exact: true }).click()
  await expect(page.getByText('Загружаем ещё чеки…')).toBeVisible()
  releaseSecond()

  await expect(rows).toHaveCount(14)
  await expect(rows.locator('p.truncate')).toHaveText(
    Array.from({ length: 14 }, (_, index) => `Магазин ${index + 1}`),
  )
  await rows.last().scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 2000)
  await page.waitForTimeout(300)
  expect(cursors).toEqual([null, 'second_page', 'second_page'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  )
})

test('shows empty state only after initial loading and opens receipt creation', async ({
  page,
}) => {
  await registerUser(page)

  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    (url) => url.pathname === '/api/v1/receipts',
    async (route) => {
      await gate
      await route.continue()
    },
  )

  const initialRequest = page.waitForRequest(
    (request) => new URL(request.url()).pathname === '/api/v1/receipts',
  )
  await page.goto('/receipts')
  await initialRequest
  await expect(page.locator('main [role="status"]')).toBeVisible()
  await expect(page.getByText('Пока нет чеков')).toBeHidden()

  release()
  await expect(page.getByText('Пока нет чеков')).toBeVisible()
  await page.locator('main').getByRole('link', { name: 'Загрузить', exact: true }).click()
  await expect(page).toHaveURL('/receipts/new')

  await page.getByRole('button', { name: 'Ввести чек без фото' }).click()
  await page.waitForURL(/\/receipts\/[0-9a-f-]+$/)
  await page.getByRole('navigation').getByRole('link', { name: 'Чеки', exact: true }).click()
  await expect(page.locator('main ul > li')).toHaveCount(1)
  await expect(page.getByText('Пока нет чеков')).toBeHidden()
})
