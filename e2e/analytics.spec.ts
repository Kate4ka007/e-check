import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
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

  const merchantRequest = page.waitForRequest('**/api/v1/analytics/by-merchant*')
  await page.goto('/analytics?from=2026-01-01&to=2026-01-31')
  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()
  await expect(page.getByText('Чеков: 1')).toBeVisible()
  await expect(page.getByText(/5[,.]70/).first()).toBeVisible()
  await expect(page.getByText('Продукты').first()).toBeVisible()
  const merchantParams = new URL((await merchantRequest).url()).searchParams
  expect(merchantParams.get('from')).toBe('2026-01-01')
  expect(merchantParams.get('to')).toBe('2026-01-31')

  const categories = page.getByRole('button', { name: 'Категории', exact: true })
  const merchants = page.getByRole('button', { name: 'Магазины', exact: true })
  const section = page.locator('section').filter({ has: merchants })
  await expect(categories).toHaveAttribute('aria-pressed', 'true')
  await expect(section.getByText('Продукты')).toBeVisible()
  await merchants.click()
  await expect(merchants).toHaveAttribute('aria-pressed', 'true')
  await expect(section.locator('li')).toHaveCount(1)
  await expect(section.locator('li')).toContainText('Mock Store')
  await expect(section.locator('li')).toContainText(/5[,.]70/)
  await categories.click()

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

const corsHeaders = {
  'Access-Control-Allow-Origin': 'http://localhost:3000',
  'Access-Control-Allow-Credentials': 'true',
}

async function mockOverview(page: Page) {
  await page.route('**/api/v1/analytics/overview*', async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    Object.assign(body.summary, { receiptCount: 2, totalMinor: 1000 })
    body.byCategory = {
      currency: body.summary.currency,
      totalMinor: 1000,
      items: [{ categoryId: null, slug: 'uncategorized', amountMinor: 1000, share: 1 }],
    }
    await route.fulfill({ response, json: body })
  })
}

test('handles merchant loading, errors, empty data and keeps breakdown in URL', async ({
  page,
}) => {
  await registerUser(page)
  await mockOverview(page)

  let mode: 'loading' | 'data' | 'error' | 'empty' = 'loading'
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const requests: string[] = []
  let overviewRequests = 0
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/analytics/overview')) overviewRequests++
  })

  await page.route('**/api/v1/analytics/by-merchant*', async (route) => {
    requests.push(new URL(route.request().url()).search)
    if (mode === 'loading') await gate
    if (mode === 'error') {
      await route.fulfill({
        status: 500,
        json: { code: 'INTERNAL_ERROR', message: 'boom' },
        headers: corsHeaders,
      })
      return
    }
    const items =
      mode === 'empty'
        ? []
        : [
            { merchantId: 'store', name: 'LIDL', amountMinor: 800, share: 0.8 },
            { merchantId: null, name: null, amountMinor: 200, share: 0.2 },
          ]
    await route.fulfill({
      json: {
        currency: 'EUR',
        totalMinor: mode === 'empty' ? 0 : 1000,
        items,
        excludedCurrencies: [],
      },
      headers: corsHeaders,
    })
  })

  const categories = page.getByRole('button', { name: 'Категории', exact: true })
  const merchants = page.getByRole('button', { name: 'Магазины', exact: true })
  const section = page.locator('section').filter({ has: merchants })
  const pie = page.getByRole('region', { name: 'Круговая' })

  await page.goto('/analytics?period=week&breakdown=unknown&source=test')
  await expect(categories).toHaveAttribute('aria-pressed', 'true')
  await expect(section.getByText('Без категории')).toBeVisible()
  await merchants.click()
  await expect(section.locator('.py-16:has(.animate-spin)')).toBeVisible()
  await expect(pie).toBeHidden()
  await expect.poll(() => new URL(page.url()).searchParams.get('breakdown')).toBe('merchants')

  mode = 'data'
  release()
  await expect(section.locator('li')).toHaveCount(2)
  await expect(section.locator('li').nth(0)).toContainText('LIDL')
  await expect(section.locator('li').nth(1)).toContainText('Без магазина')
  await expect(pie).toBeVisible()
  expect(requests).toHaveLength(1)
  expect(new URLSearchParams(requests[0]).get('period')).toBe('week')

  await page.reload()
  await expect(merchants).toHaveAttribute('aria-pressed', 'true')
  await expect(section.getByText('Без магазина')).toBeVisible()

  mode = 'error'
  await page.getByRole('combobox', { name: 'Период' }).click()
  await page.getByRole('option', { name: 'Этот год' }).click()
  await expect(section.getByText('Не удалось загрузить аналитику.')).toBeVisible()
  await expect(section.locator('li')).toHaveCount(0)
  await expect(pie).toBeHidden()
  await expect(merchants).toBeEnabled()
  await expect(merchants).toHaveAttribute('aria-pressed', 'true')
  expect(new URLSearchParams(requests.at(-1)).get('period')).toBe('year')
  await expect
    .poll(() => Object.fromEntries(new URL(page.url()).searchParams))
    .toEqual({ period: 'year', breakdown: 'merchants', source: 'test' })

  mode = 'empty'
  const overviewsBeforeRetry = overviewRequests
  await section.getByRole('button', { name: 'Повторить' }).click()
  await expect(section.getByText('Нет данных по магазинам за этот период')).toBeVisible()
  await expect(pie).toBeHidden()
  expect(overviewRequests).toBe(overviewsBeforeRetry)

  mode = 'data'
  await page.getByRole('combobox', { name: 'Период' }).click()
  await page.getByRole('option', { name: 'Свои даты' }).click()
  await page.getByLabel('С', { exact: true }).fill('2026-01-01')
  const customRequest = page.waitForRequest('**/api/v1/analytics/by-merchant*')
  await page.getByLabel('По', { exact: true }).fill('2026-01-31')
  const customParams = new URL((await customRequest).url()).searchParams
  await expect
    .poll(() => Object.fromEntries(new URLSearchParams(requests.at(-1))))
    .toMatchObject({ from: '2026-01-01', to: '2026-01-31' })
  expect(customParams.get('from')).toBe('2026-01-01')
  await expect(section.getByText('Без магазина')).toBeVisible()
  await expect(merchants).toHaveAttribute('aria-pressed', 'true')

  await categories.click()
  await expect(section.getByText('Без категории')).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.has('breakdown')).toBe(false)
  expect(new URL(page.url()).searchParams.get('source')).toBe('test')
})

test('fits categories and merchants on mobile widths', async ({ page }) => {
  await registerUser(page)
  await mockOverview(page)
  const longName = 'Очень длинное название магазина '.repeat(6).trim()
  await page.route('**/api/v1/analytics/by-merchant*', (route) =>
    route.fulfill({
      json: {
        currency: 'EUR',
        totalMinor: 123456789,
        items: [{ merchantId: 'store', name: longName, amountMinor: 123456789, share: 1 }],
        excludedCurrencies: [],
      },
      headers: corsHeaders,
    }),
  )

  await page.goto('/analytics')
  const categories = page.getByRole('button', { name: 'Категории', exact: true })
  const merchants = page.getByRole('button', { name: 'Магазины', exact: true })
  const row = page.locator('section').filter({ has: merchants }).locator('li')

  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const button of [categories, merchants]) {
      await button.click()
      await expect(row).toContainText(button === merchants ? longName : 'Без категории')
      await expect(button).toHaveAttribute('aria-pressed', 'true')
      for (const control of [categories, merchants]) {
        await expect(control).toBeInViewport({ ratio: 1 })
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true)
      if (button === merchants) {
        const name = row.locator('span').first()
        const amount = row.locator('span').last()
        await expect(name).toHaveCSS('text-overflow', 'ellipsis')
        expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        await expect(amount).toHaveText(/1\s?234\s?567[,.]89/)
        expect(
          await amount.evaluate((el) => {
            const rect = el.getBoundingClientRect()
            return (
              rect.left >= 0 && rect.right <= window.innerWidth && el.scrollWidth <= el.clientWidth
            )
          }),
        ).toBe(true)
      }
    }
  }
})
