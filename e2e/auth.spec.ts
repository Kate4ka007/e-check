import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { registerUser } from './helpers.js'

test('redirects unauthenticated user from protected routes to landing', async ({ page }) => {
  await page.goto('/receipts')
  await expect(page).toHaveURL('/')

  await page.goto('/account')
  await expect(page).toHaveURL('/')
})

test('registers, keeps session across reload, redirects guest routes, and logs out', async ({
  page,
}) => {
  const { email } = await registerUser(page)

  await page.reload()
  await expect(page).toHaveURL('/receipts')
  await expect(page.getByRole('link', { name: email })).toBeVisible()

  await page.goto('/login')
  await expect(page).toHaveURL('/receipts')

  await page.getByRole('button', { name: 'Выйти' }).click()
  await expect(page).toHaveURL('/')

  await page.goto('/receipts')
  await expect(page).toHaveURL('/')
})

test('logs in with existing credentials', async ({ page }) => {
  const { email, password } = await registerUser(page)
  await page.getByRole('button', { name: 'Выйти' }).click()
  await expect(page).toHaveURL('/')

  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Войти' }).click()

  await expect(page).toHaveURL('/receipts')
  await expect(page.getByRole('heading', { name: 'Чеки' })).toBeVisible()
})

test('shows error on invalid login credentials', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill(`missing-${randomUUID()}@example.com`)
  await page.getByLabel('Пароль', { exact: true }).fill('WrongPassword1!')
  await page.getByRole('button', { name: 'Войти' }).click()

  await expect(page.getByText('Неверный email или пароль')).toBeVisible()
  await expect(page).toHaveURL('/login')
})

test('shows error on duplicate email registration', async ({ page }) => {
  const { email, password } = await registerUser(page)
  await page.getByRole('button', { name: 'Выйти' }).click()
  await expect(page).toHaveURL('/')

  await page.goto('/register')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()

  await expect(page.getByText('Этот email уже занят')).toBeVisible()
  await expect(page).toHaveURL('/register')
})
