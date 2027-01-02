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
  const filtersButton = page.getByRole('button', { name: /^Фильтры/ })
  const dialog = page.getByRole('dialog')
  const showFilters = dialog.getByRole('button', { name: 'Показать' })
  const chip = (name: string) => page.getByRole('button', { name: `Удалить фильтр «${name}»` })
  const sort = page.getByRole('combobox', { name: 'Сортировка' })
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
    await filtersButton.click()
    await dialog.getByRole('radio', { name: 'Подтверждён' }).check()
    await showFilters.click()
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL('/receipts?status=CONFIRMED')
    await expect(merchants).toHaveText(['Евроопт'])
    await page.getByRole('link', { name: 'Сбросить всё' }).click()
    await expect(page).toHaveURL('/receipts')
  })

  await test.step('period filters', async () => {
    await page.clock.setFixedTime(new Date('2026-03-15T10:00:00Z'))
    await filtersButton.click()
    await dialog.getByRole('button', { name: 'Прошлый месяц' }).click()
    await showFilters.click()
    await expect(page).toHaveURL('/receipts?from=2026-02-01&to=2026-02-28')
    await expect(merchants).toHaveText(['Соседи'])
    await chip('Прошлый месяц').click()
    await expect(page).toHaveURL('/receipts')
  })

  await test.step('sorting', async () => {
    await select('Сортировка', 'Сначала дороже')
    await expect(merchants).toHaveText(['Евроопт', 'Корона', 'Соседи'])
    await select('Сортировка', 'Сначала дешевле')
    await expect(merchants).toHaveText(['Соседи', 'Корона', 'Евроопт'])
  })

  await test.step('URL persistence', async () => {
    await filtersButton.click()
    await dialog.getByRole('button', { name: 'Свой период' }).click()
    await from.fill('2026-01-10')
    await from.blur()
    await to.fill('2026-01-01')
    await to.blur()
    await expect(page.getByText('Дата начала позже даты окончания.')).toBeVisible()
    await expect(to).toHaveValue('')
    await showFilters.click()
    await expect(page).toHaveURL(/from=2026-01-10/)

    const url = page.url()
    await page.reload()
    await expect(merchants).toHaveText(['Соседи', 'Корона', 'Евроопт'])
    await expect(sort).toContainText('Сначала дешевле')
    await expect(chip('С 10.01')).toBeVisible()

    await page.getByRole('link', { name: /Корона/ }).click()
    await expect(page).toHaveURL(/\/receipts\/[0-9a-f-]+$/)
    await page.goBack()
    await expect(page).toHaveURL(url)
    await expect(merchants).toHaveText(['Соседи', 'Корона', 'Евроопт'])
    await expect(sort).toContainText('Сначала дешевле')
  })

  await test.step('desktop filters and closing outside', async () => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await filtersButton.click()
    await from.fill('2026-01-10')
    await to.fill('2026-01-15')
    await dialog.getByRole('radio', { name: 'Подтверждён' }).check()
    await showFilters.click()
    await expect(chip('10.01–15.01')).toBeVisible()
    await expect(merchants).toHaveText(['Евроопт'])

    await filtersButton.click()
    await page.mouse.click(5, 200)
    await expect(dialog).toBeHidden()

    await page.getByRole('link', { name: 'Сбросить всё' }).click()
    await expect(page).toHaveURL('/receipts')
    await expect(merchants).toHaveText(['Корона', 'Соседи', 'Евроопт'])
  })

  await test.step('nothing found', async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    await search.fill('несуществующий магазин')
    await expect(page.getByText('Ничего не найдено')).toBeVisible()
    await expect(page.getByText('Пока нет чеков')).toBeHidden()
    await page.getByRole('button', { name: 'Сбросить', exact: true }).last().click()
    await expect(page).toHaveURL('/receipts')
    await expect(search).toHaveValue('')
    await expect(sort).toContainText('Сначала новые')
    await expect(merchants).toHaveText(['Корона', 'Соседи', 'Евроопт'])
    await filtersButton.click()
    await expect(dialog.getByRole('radio', { name: 'Без архивных' })).toBeChecked()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  })
})
