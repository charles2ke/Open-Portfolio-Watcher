import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function signInAsGuest(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: /guest/i }).click()
  await page.getByRole('button', { name: /Get started/ }).click()
  await expect(page.getByTestId('current-user')).toContainText('Guest')
}

async function openModule(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Research modules' }).getByRole('button', { name, exact: true }).click()
  await expect(page.getByRole('heading', { level: 2, name })).toBeVisible()
}

const BROKER_CSV = [
  'Date,Type,Ticker,Quantity,Price,Fee',
  '2025-01-02,Buy,REAL,10,100,5',
  '2025-03-03,Buy,REAL,10,120,5',
  '2025-06-02,Sell,REAL,12,150,6',
  '31/31/2025,Buy,REAL,1,1,0',
].join('\n')

async function importTrades(page: Page) {
  await page.getByLabel('CSV file').setInputFiles({ name: 'trades.csv', mimeType: 'text/csv', buffer: Buffer.from(BROKER_CSV) })
}

async function openTab(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click()
}

async function expectNoOverflow(page: Page, name: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(0)
}

async function openPriceAlerts(page: Page) {
  await openModule(page, 'Price Alerts')
}

test.describe('Portfolio Watcher', () => {
  test('shows the login options', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('button', { name: /Microsoft/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Google/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /guest/i })).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/login.png', fullPage: true })
  })

  test('loads from any sub-path, as GitHub Pages serves it under the repository name', async ({ page }) => {
    // Pages does not redirect a project site's old path after a repository rename, so the
    // page must only request files inside whatever folder it is served from.
    const sitePath = '/Renamed-Repository/'
    const outside: string[] = []
    await page.route('/**', async (route) => {
      const url = new URL(route.request().url())
      if (!url.pathname.startsWith(sitePath)) {
        outside.push(url.pathname)
        await route.fulfill({ status: 404 })
        return
      }
      url.pathname = url.pathname.slice(sitePath.length - 1)
      await route.fulfill({ response: await route.fetch({ url: url.href }) })
    })
    await page.goto(sitePath)
    await page.getByRole('button', { name: /guest/i }).click()
    await page.getByRole('button', { name: /Get started/ }).click()
    await expect(page.getByTestId('current-user')).toContainText('Guest')
    await page.screenshot({ path: 'test-results/screenshots/sub-path.png', fullPage: true })
    expect(outside).toEqual([])
  })

  test('signs in with Microsoft in demo mode', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /Microsoft/ }).click()
    await page.getByRole('button', { name: /Get started/ }).click()
    await expect(page.getByTestId('current-user')).toContainText('Microsoft Demo User')
  })

  test('adds a ticker, shows its movement and alerts', async ({ page }) => {
    await signInAsGuest(page)
    await openPriceAlerts(page)
    await expect(page.getByTestId('watchlist-empty')).toBeVisible()

    await page.getByLabel('Ticker symbol').fill('MSFT')
    await page.getByLabel('Alert on dip %').fill('1')
    await page.getByLabel('Alert on rise %').fill('1')
    await page.getByLabel('Email address').fill('trader@example.com')
    await page.getByRole('button', { name: 'Add to watchlist' }).click()

    const card = page.getByTestId('ticker-MSFT')
    await expect(card).toBeVisible()
    await expect(card.getByRole('img', { name: 'MSFT price movement' })).toBeVisible()
    await expect(card.getByRole('status')).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/watchlist.png', fullPage: true })

    await card.getByRole('button', { name: /Remove MSFT/ }).click()
    await expect(page.getByTestId('watchlist-empty')).toBeVisible()
  })

  test('suggests tickers while typing', async ({ page }) => {
    await signInAsGuest(page)
    await openPriceAlerts(page)
    const input = page.getByRole('combobox', { name: 'Ticker symbol' })
    await input.fill('micro')
    await expect(page.getByRole('option', { name: /MSFT Microsoft/ })).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/ticker-suggestions.png', fullPage: true })
    await page.getByRole('option', { name: /MSFT Microsoft/ }).click()
    await expect(input).toHaveValue('MSFT')
    await expect(page.getByRole('listbox')).toBeHidden()

    await input.fill('goog')
    await input.press('ArrowDown')
    await input.press('ArrowDown')
    await input.press('Enter')
    await expect(input).toHaveValue('GOOGL')
  })

  test('validates the ticker form', async ({ page }) => {
    await signInAsGuest(page)
    await openPriceAlerts(page)
    await page.getByLabel('Ticker symbol').fill('123')
    await page.getByRole('button', { name: 'Add to watchlist' }).click()
    await expect(page.getByRole('alert')).toContainText('valid ticker symbol')
  })

  test('supports SMS and WhatsApp channels', async ({ page }) => {
    await signInAsGuest(page)
    await openPriceAlerts(page)
    await page.getByRole('checkbox', { name: 'Email' }).uncheck()
    await page.getByRole('checkbox', { name: 'SMS' }).check()
    await page.getByRole('checkbox', { name: 'WhatsApp' }).check()
    await page.getByLabel('Ticker symbol').fill('TSLA')
    await page.getByLabel('Phone number').fill('+15551234567')
    await page.getByRole('button', { name: 'Add to watchlist' }).click()
    const card = page.getByTestId('ticker-TSLA')
    await expect(card.getByText('SMS')).toBeVisible()
    await expect(card.getByText('WhatsApp')).toBeVisible()
  })

  test('toggles the dark theme and persists it', async ({ page }) => {
    await signInAsGuest(page)
    await page.getByTestId('theme-toggle').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.screenshot({ path: 'test-results/screenshots/dark-theme.png', fullPage: true })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  })

  test('persists the watchlist across reloads and logs out', async ({ page }) => {
    await signInAsGuest(page)
    await openPriceAlerts(page)
    await page.getByLabel('Ticker symbol').fill('AAPL')
    await page.getByLabel('Email address').fill('trader@example.com')
    await page.getByRole('button', { name: 'Add to watchlist' }).click()
    await expect(page.getByTestId('ticker-AAPL')).toBeVisible()

    await page.reload()
    await openPriceAlerts(page)
    await expect(page.getByTestId('ticker-AAPL')).toBeVisible()

    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page.getByRole('button', { name: /guest/i })).toBeVisible()
  })

  test('moves through the research workflow from discovery to reporting', async ({ page }) => {
    await signInAsGuest(page)
    await openModule(page, 'Dashboard')
    await expect(page.getByRole('heading', { level: 2, name: 'Dashboard' })).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/dashboard.png', fullPage: true })

    await openModule(page, 'Discover')
    await expect(page.getByRole('table', { name: /Screener results/i })).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/screener.png', fullPage: true })

    await page.getByLabel('Search companies, tickers or exchanges').fill('ARCL')
    await page.locator('.global-search__result').first().click()
    await expect(page.getByRole('heading', { level: 2, name: 'Company Research' })).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/company-overview.png', fullPage: true })

    await page.getByRole('tab', { name: 'Valuation' }).click()
    await expect(page.getByText('Implied value per share')).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/dcf.png', fullPage: true })
    await page.getByRole('button', { name: 'Save DCF as report' }).click()

    await page.getByRole('tab', { name: 'Technicals' }).click()
    await page.screenshot({ path: 'test-results/screenshots/technicals.png', fullPage: true })

    await openModule(page, 'Portfolio')
    await page.screenshot({ path: 'test-results/screenshots/portfolio.png', fullPage: true })

    await openModule(page, 'Macro')
    await page.screenshot({ path: 'test-results/screenshots/macro.png', fullPage: true })

    await openModule(page, 'Reports')
    await expect(page.getByText(/ARCL · DCF valuation/).first()).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/reports.png', fullPage: true })
  })

  test('has no horizontal overflow on mobile viewports', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await signInAsGuest(page)
    await openPriceAlerts(page)
    await page.getByLabel('Ticker symbol').fill('NVDA')
    await page.getByLabel('Email address').fill('trader@example.com')
    await page.getByRole('button', { name: 'Add to watchlist' }).click()
    await expect(page.getByTestId('ticker-NVDA')).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await page.screenshot({ path: 'test-results/screenshots/mobile.png', fullPage: true })
  })

  test('keeps every research module inside the mobile viewport', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 })
    await signInAsGuest(page)
    const modules = [
      'Dashboard',
      'Discover',
      'Company Research',
      'Portfolio',
      'Accounts & Tax',
      'Macro',
      'Watchlists',
      'Reports',
      'Price Alerts',
      'Settings',
    ]
    for (const name of modules) {
      await openModule(page, name)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(0)
    }
    await page.screenshot({ path: 'test-results/screenshots/mobile-settings.png', fullPage: true })
  })

  test('returns to the top of the page when a module changes', async ({ page }) => {
    await signInAsGuest(page)
    await openModule(page, 'Discover')
    await page.evaluate(() => globalThis.scrollTo(0, 800))
    await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBeGreaterThan(0)
    await openModule(page, 'Portfolio')
    await expect.poll(() => page.evaluate(() => globalThis.scrollY)).toBe(0)
  })

  test('imports a broker file, applies a split and a dividend, and exports the tax report', async ({ page }, testInfo) => {
    const shot = (name: string) => page.screenshot({ path: `test-results/screenshots/${testInfo.project.name}-${name}.png`, fullPage: true })
    await signInAsGuest(page)
    await page.getByRole('button', { name: 'New portfolio' }).click()
    await openModule(page, 'Accounts & Tax')
    await importTrades(page)
    await expect(page.getByText('3 new, 0 already recorded, 1 with errors.')).toBeVisible()
    await expectNoOverflow(page, 'Import')
    await shot('import-preview')
    await page.getByRole('button', { name: 'Import 3 transactions' }).click()
    await expect(page.getByRole('status')).toContainText('3 transactions imported')
    await importTrades(page)
    await expect(page.getByText('0 new, 3 already recorded, 1 with errors.')).toBeVisible()

    await openTab(page, 'Activity')
    await page.getByLabel('Date', { exact: true }).fill('2025-07-01')
    await page.getByLabel('Security', { exact: true }).fill('REAL')
    await page.getByLabel('New shares per share held').fill('2')
    await page.getByRole('button', { name: 'Record', exact: true }).click()
    await page.getByRole('combobox', { name: 'Activity' }).selectOption('dividend')
    await page.getByLabel('Security', { exact: true }).fill('REAL')
    await page.getByLabel('Total amount').fill('40')
    await page.getByRole('button', { name: 'Record', exact: true }).click()
    const history = page.getByRole('table', { name: 'Account history' })
    await expect(history).toContainText('2 new per share held')
    await expect(history).toContainText('40.00')
    await expectNoOverflow(page, 'Activity')
    await shot('activity')

    await openTab(page, 'Tax report')
    // FIFO: 12 x 150 - 6 fee - (10 x 100 + 5) - 2 x 120.5 = 548
    await expect(page.getByText('548.00').first()).toBeVisible()
    await expectNoOverflow(page, 'Tax report')
    await shot('tax-report')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export CSV' }).click()
    expect(await readFile(await (await download).path(), 'utf8')).toContain('548')
    const popup = page.waitForEvent('popup')
    await page.getByRole('button', { name: 'Export PDF' }).click()
    await expect((await popup).locator('body')).toContainText('548')

    for (const name of ['Performance', 'Net worth', 'Planning']) {
      await openTab(page, name)
      await expectNoOverflow(page, name)
      await shot(name.toLowerCase().replace(' ', '-'))
    }
  })

  test('restores an encrypted backup after site data is cleared', async ({ page }) => {
    await signInAsGuest(page)
    await openPriceAlerts(page)
    await page.getByLabel('Ticker symbol').fill('AAPL')
    await page.getByLabel('Email address').fill('trader@example.com')
    await page.getByRole('button', { name: 'Add to watchlist' }).click()
    await openModule(page, 'Accounts & Tax')
    await importTrades(page)
    await page.getByRole('button', { name: 'Import 3 transactions' }).click()
    await openModule(page, 'Portfolio')
    await page.getByRole('button', { name: 'Save risk report' }).click()
    await openModule(page, 'Discover')
    await openModule(page, 'Settings')
    const stored = () =>
      page.evaluate(() =>
        Object.fromEntries(
          Object.entries(localStorage).filter(([key]) => /watches|portfolios|reports|screens|watchlists/.test(key)),
        ),
      )
    const before = await stored()
    expect(Object.keys(before).length).toBeGreaterThanOrEqual(4)

    await page.getByLabel('New passphrase').fill('correct horse battery')
    await page.getByLabel('Repeat passphrase').fill('correct horse battery')
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export backup' }).click()
    const contents = await readFile(await (await download).path())
    expect(contents.toString()).not.toContain('trader@example.com')

    await page.evaluate(() => localStorage.clear())
    await page.goto('about:blank')
    await signInAsGuest(page)
    await openModule(page, 'Settings')
    await page.getByLabel('Backup file').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: contents })
    await page.getByLabel('Backup passphrase').fill('correct horse battery')
    await page.getByRole('button', { name: 'Open backup' }).click()
    await expect(page.getByText(/This backup has/)).toBeVisible()
    await page.screenshot({ path: 'test-results/screenshots/backup-restore.png', fullPage: true })
    await page.getByRole('button', { name: 'Replace my data with this backup' }).click()
    await expect(page.getByText('Backup restored.')).toBeVisible()
    const after = await stored()
    for (const [key, value] of Object.entries(before)) expect(JSON.parse(after[key])).toEqual(JSON.parse(value))
    await openPriceAlerts(page)
    await expect(page.getByTestId('ticker-AAPL')).toBeVisible()
  })

  test('opens offline after the first visit', async ({ page, context }) => {
    await page.goto('/')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByRole('button', { name: /guest/i })).toBeVisible()
    await page.getByRole('button', { name: /guest/i }).click()
    await expect(page.getByTestId('setup-page')).toBeVisible()
  })
})
