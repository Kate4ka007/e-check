import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'

export async function registerUser(page: Page) {
  const email = `e2e-${randomUUID()}@example.com`
  const password = 'E2ePassword1!'

  await page.goto('/register')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Пароль', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Создать аккаунт' }).click()
  await expect(page).toHaveURL('/receipts')

  return { email, password }
}
