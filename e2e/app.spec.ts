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

async function openPriceAlerts(page: Page) {
  await openModule(page, 'Price Alerts')
}

test.describe('Portfolio Watcher', () => {
  test('ships a restrictive content security policy', async ({ page }) => {
    await page.goto('/')
    const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    expect(policy).toContain("default-src 'self'")
    expect(policy).toContain("object-src 'none'")
    expect(policy).not.toContain('frame-ancestors')
  })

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

  test('adds a ticker and keeps demo quotes from triggering alerts', async ({ page }) => {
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
    await expect(card).toContainText('Unavailable — showing demo data only.')
    await expect(card.getByRole('img', { name: 'MSFT price movement' })).toBeVisible()
    await expect(card.getByRole('status')).toHaveCount(0)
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
})
