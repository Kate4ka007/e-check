import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { registerUser } from './helpers.js'

const receiptImage = join(import.meta.dirname, 'fixtures', 'receipt.jpg')
const fixedNow = new Date('2026-01-20T10:00:00.000Z')

async function uploadAndConfirmReceipt(page: Page) {
  await page.goto('/receipts/new')
  await page.locator('input[type="file"]').first().setInputFiles(receiptImage)
  await page.getByRole('button', { name: 'Загрузить' }).click()
  await page.waitForURL(/\/receipts\/[0-9a-f-]+$/, { timeout: 90_000 })
  await expect(page.getByPlaceholder('Название как на чеке')).toHaveValue('Mock Store')
  await page.getByRole('button', { name: 'Подтвердить' }).click()
  await expect(page.getByText('Подтверждён')).toBeVisible()
  return page.url()
}

async function createBudget(page: Page) {
  await page.goto('/account')
  await page.getByRole('button', { name: 'Добавить лимит' }).first().click()
  await expect(page.getByRole('heading', { name: 'Новый лимит' })).toBeVisible()
  await page.getByRole('radio', { name: 'Все расходы' }).click()
  await page.getByLabel('Название').fill('Ежемесячный')
  const limitInput = page.getByRole('textbox', { name: 'Лимит за период' })
  await limitInput.fill('200')
  await limitInput.blur()
  await expect(limitInput).toHaveValue('200.00')
  await page.getByRole('button', { name: 'Сохранить' }).click()
  await expect(page.getByText('Ежемесячный')).toBeVisible()
}

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('login, register, error state, and demo', async ({ page }) => {
    await page.clock.setFixedTime(fixedNow)

    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Добро пожаловать' })).toBeVisible()
    await expect(page).toHaveScreenshot('login-desktop.png')

    await page.getByLabel('Email').fill('missing@example.com')
    await page.getByLabel('Пароль', { exact: true }).fill('WrongPassword1!')
    await page.getByRole('button', { name: 'Войти' }).click()
    await expect(page.getByText('Неверный email или пароль')).toBeVisible()
    await expect(page).toHaveScreenshot('login-error-desktop.png')

    await page.goto('/register')
    await expect(page.getByRole('heading', { name: 'Регистрация' })).toBeVisible()
    await expect(page).toHaveScreenshot('register-desktop.png')

    await page.addInitScript(() => {
      window.localStorage.setItem('e-check:demo-tour-seen', '1')
    })
    await page.goto('/demo')
    await expect(page.getByPlaceholder('Название как на чеке')).toBeVisible()
    await expect(page).toHaveScreenshot('demo-desktop.png')
  })

  test('receipts, detail, analytics, account, and budgets', async ({ page }) => {
    await registerUser(page)
    const headerEmail = page.locator('header a[href="/account"]')

    await expect(page.getByText('Пока нет чеков')).toBeVisible()
    await expect(page).toHaveScreenshot('receipts-empty-desktop.png', { mask: [headerEmail] })

    await page.goto('/account')
    await expect(page.getByText('Лимитов пока нет.')).toBeVisible()
    await expect(page).toHaveScreenshot('account-empty-desktop.png', {
      mask: [headerEmail, page.locator('main p').first()],
    })

    const receiptUrl = await uploadAndConfirmReceipt(page)
    await expect(page).toHaveScreenshot('receipt-detail-desktop.png', { mask: [headerEmail] })

    await page.goto('/receipts')
    await expect(page.getByRole('link', { name: /Mock Store/ })).toBeVisible()
    await expect(page).toHaveScreenshot('receipts-list-desktop.png', { mask: [headerEmail] })

    await createBudget(page)
    await expect(page).toHaveScreenshot('account-budgets-desktop.png', {
      mask: [headerEmail, page.locator('main p').first(), page.getByText(/Период:/)],
    })

    await page.goto('/analytics?from=2026-01-01&to=2026-01-31')
    await expect(page.getByText('Чеков: 1')).toBeVisible()
    await expect(page.locator('canvas').first()).toBeVisible()
    await page.waitForTimeout(1200)
    await expect(page).toHaveScreenshot('analytics-desktop.png', { mask: [headerEmail] })
    await page.getByRole('button', { name: 'Магазины', exact: true }).click()
    await expect(page.getByText('Mock Store', { exact: true })).toBeVisible()
    await page.waitForTimeout(1200)
    await expect(page).toHaveScreenshot('analytics-merchants-desktop.png', { mask: [headerEmail] })

    expect(receiptUrl).toMatch(/\/receipts\/[0-9a-f-]+$/)
  })
})

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('login, receipts, detail, analytics, and budgets', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: 'Добро пожаловать' })).toBeVisible()
    await expect(page).toHaveScreenshot('login-mobile.png')

    await registerUser(page)
    await expect(page.getByText('Пока нет чеков')).toBeVisible()
    await expect(page).toHaveScreenshot('receipts-empty-mobile.png')

    await uploadAndConfirmReceipt(page)
    await expect(page).toHaveScreenshot('receipt-detail-mobile.png')

    await page.goto('/receipts')
    await expect(page.getByRole('link', { name: /Mock Store/ })).toBeVisible()
    await expect(page).toHaveScreenshot('receipts-list-mobile.png')

    await createBudget(page)
    await expect(page).toHaveScreenshot('account-budgets-mobile.png', {
      mask: [page.locator('main p').first(), page.getByText(/Период:/)],
    })

    await page.goto('/analytics?from=2026-01-01&to=2026-01-31')
    await expect(page.getByText('Чеков: 1')).toBeVisible()
    await expect(page.locator('canvas').first()).toBeVisible()
    await page.waitForTimeout(1200)
    await expect(page).toHaveScreenshot('analytics-mobile.png')
    await page.getByRole('button', { name: 'Магазины', exact: true }).click()
    await expect(page.getByText('Mock Store', { exact: true })).toBeVisible()
    await page.waitForTimeout(1200)
    await expect(page).toHaveScreenshot('analytics-merchants-mobile.png')
  })
})
