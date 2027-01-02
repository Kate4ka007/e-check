import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { registerUser } from './helpers.js'

const api = 'http://localhost:3001/api/v1/receipts'

test('searches, filters and sorts receipts and keeps the state in the URL', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerUser(page)

  const fixtures = [
    { merchantName: 'Евроопт', purchasedAt: '2026-01-10', totalMinor: 3000, item: 'Яблоки' },
    { merchantName: 'Соседи', purchasedAt: '2026-02-10', totalMinor: 1000, item: 'Молоко' },
    { merchantName: 'Корона', purchasedAt: '2026-03-10', totalMinor: 2000, item: 'Хлеб' },
  ]
  for (const [index, { item, ...data }] of fixtures.entries()) {
    const created = await page.request.post(`${api}/upload`, {
      headers: { 'Idempotency-Key': randomUUID() },
      multipart: { entryMode: 'MANUAL' },
    })
    expect(created.ok()).toBe(true)
    const { receiptId } = (await created.json()) as { receiptId: string }
    const updated = await page.request.patch(`${api}/${receiptId}`, {
      data: {
        ...data,
        currency: 'BYN',
        items: [
          {
            name: item,
            lineType: 'ITEM',
            quantity: '1',
            unit: 'PCS',
            unitPriceMinor: null,
            totalPriceMinor: data.totalMinor,
            categoryId: null,
          },
        ],
      },
    })
    expect(updated.ok(), await updated.text()).toBe(true)
    if (index === 0) {
      expect((await page.request.post(`${api}/${receiptId}/confirm`)).ok()).toBe(true)
    }
  }

  await page.goto('/receipts')
  const merchants = page.locator('main ul > li p.truncate')
  const search = page.getByRole('searchbox', { name: 'Поиск по магазину и позициям' })
  const reset = page.getByRole('button', { name: 'Сбросить', exact: true }).first()
  const status = page.getByRole('combobox', { name: 'Статус' })
  const sort = page.getByRole('combobox', { name: 'Сортировка' })
  const order = page.getByRole('combobox', { name: 'Порядок' })
  const from = page.getByLabel('Дата покупки с')
  const to = page.getByLabel('Дата покупки по')

  async function select(name: string, option: string) {
    await page.getByRole('combobox', { name, exact: true }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }

  await expect(merchants).toHaveText(['Корона', 'Соседи', 'Евроопт'])

  const searches: (string | null)[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/receipts') searches.push(url.searchParams.get('search'))
  })

  await test.step('search', async () => {
    await search.pressSequentially('Молоко', { delay: 30 })
    await expect(page).toHaveURL(/search=/)
    await expect(merchants).toHaveText(['Соседи'])
    expect(searches).toEqual(['Молоко'])

    await search.fill('евро')
    await expect(merchants).toHaveText(['Евроопт'])
    await search.fill('')
    await expect(page).toHaveURL('/receipts')
    await expect(merchants).toHaveText(['Корона', 'Соседи', 'Евроопт'])
    expect(searches.at(-1)).toBeNull()
  })

  await test.step('status filter', async () => {
    await select('Статус', 'Подтверждён')
    await expect(page).toHaveURL('/receipts?status=CONFIRMED')
    await expect(merchants).toHaveText(['Евроопт'])
  })

  await test.step('sorting', async () => {
    await reset.click()
    await expect(page).toHaveURL('/receipts')
    await select('Сортировка', 'Сумма')
    await expect(merchants).toHaveText(['Евроопт', 'Корона', 'Соседи'])
    await select('Порядок', 'По возрастанию')
    await expect(merchants).toHaveText(['Соседи', 'Корона', 'Евроопт'])
  })

  await test.step('URL persistence', async () => {
    await from.fill('2026-01-10')
    await from.blur()
    await expect(page).toHaveURL(/from=2026-01-10/)
    await to.fill('2026-01-01')
    await to.blur()
    await expect(page.getByText('Дата начала позже даты окончания.')).toBeVisible()
    await expect(to).toHaveValue('')

    const url = page.url()
    await page.reload()
    await expect(merchants).toHaveText(['Соседи', 'Корона', 'Евроопт'])
    await expect(sort).toContainText('Сумма')
    await expect(order).toContainText('По возрастанию')
    await expect(from).toHaveValue('2026-01-10')

    await page.getByRole('link', { name: /Корона/ }).click()
    await expect(page).toHaveURL(/\/receipts\/[0-9a-f-]+$/)
    await page.goBack()
    await expect(page).toHaveURL(url)
    await expect(merchants).toHaveText(['Соседи', 'Корона', 'Евроопт'])
    await expect(sort).toContainText('Сумма')
  })

  await test.step('nothing found', async () => {
    await search.fill('несуществующий магазин')
    await expect(page.getByText('Ничего не найдено')).toBeVisible()
    await expect(page.getByText('Пока нет чеков')).toBeHidden()
    await page.getByRole('button', { name: 'Сбросить', exact: true }).last().click()
    await expect(page).toHaveURL('/receipts')
    await expect(search).toHaveValue('')
    await expect(status).toContainText('Без архивных')
    await expect(sort).toContainText('Дата покупки')
    await expect(order).toContainText('По убыванию')
    await expect(merchants).toHaveText(['Корона', 'Соседи', 'Евроопт'])
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
