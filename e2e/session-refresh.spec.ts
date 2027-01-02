import { expect, test } from '@playwright/test'
import { registerUser } from './helpers.js'

test('redirects an expired session to login and returns to the original page', async ({
  page,
  context,
}) => {
  const { email, password } = await registerUser(page)
  await page.goto('/analytics')
  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()

  await context.clearCookies()
  const refresh = page.waitForResponse('**/api/v1/auth/refresh')
  await page.getByRole('combobox', { name: 'Период' }).click()
  await page.getByRole('option', { name: 'Эта неделя' }).click()
  expect((await refresh).status()).toBe(401)

  await expect(page).toHaveURL(/\/login\?redirect=/)
  expect(new URL(page.url()).searchParams.get('redirect')).toBe('/analytics?period=week')
  await expect(page.getByRole('button', { name: 'Выйти' })).toBeHidden()

  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти' }).click()

  await expect(page).toHaveURL('/analytics?period=week')
  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()
  await expect(page.getByRole('link', { name: email })).toBeVisible()
})

test('refreshes an expired access token without logging out', async ({ page, context }) => {
  const { email } = await registerUser(page)
  await page.goto('/analytics?period=week')
  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()

  await context.clearCookies({ name: 'access_token' })
  const refresh = page.waitForResponse('**/api/v1/auth/refresh')
  await page.getByRole('combobox', { name: 'Период' }).click()
  await page.getByRole('option', { name: 'Этот месяц' }).click()
  expect((await refresh).status()).toBe(200)

  await expect(page.getByRole('heading', { name: 'Расходы' })).toBeVisible()
  await expect(page.getByText('Не удалось загрузить аналитику.')).toBeHidden()
  await expect(page).toHaveURL('/analytics')
  await expect(page.getByRole('link', { name: email })).toBeVisible()
})
