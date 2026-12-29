import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { navigate } from './lib/navigation'
import { encryptBackup, collectBackup } from './research/backup'
import { STORAGE_KEYS, readJSON, writeJSON } from './lib/storage'
import type { Watch } from './lib/types'

vi.mock('./lib/navigation', () => ({ navigate: vi.fn() }))

const watch: Watch = {
  id: 'w1',
  symbol: 'MSFT',
  dipPercent: 0.01,
  risePercent: 0.01,
  channels: ['email'],
  email: 'ada@example.com',
  phone: '',
}

beforeEach(() => {
  window.location.hash = ''
})

afterEach(() => {
  vi.useRealTimers()
})

async function signInAsGuest() {
  render(<App />)
  await userEvent.click(screen.getByRole('button', { name: /guest/i }))
  await userEvent.click(screen.getByRole('button', { name: /Get started/ }))
}

/** The price-alert watchlist is one module of the research workspace. */
async function openPriceAlerts() {
  await userEvent.click(screen.getByRole('button', { name: 'Price Alerts' }))
}

describe('App', () => {
  it('shows the login screen first and signs in as guest', async () => {
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: /guest/i }))
    expect(screen.getByTestId('setup-page')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Get started/ }))
    expect(screen.getByTestId('current-user')).toHaveTextContent('Guest')
    await openPriceAlerts()
    expect(screen.getByTestId('watchlist-empty')).toBeInTheDocument()
  })

  it('restores an existing session and watchlist', async () => {
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'google' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    expect(screen.getByTestId('current-user')).toHaveTextContent('Ada')
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('ticker-MSFT')).toBeInTheDocument())
    await waitFor(() => expect(screen.getAllByRole('status').length).toBeGreaterThan(0))
  })

  it('reloads every module after a backup is restored', async () => {
    writeJSON(STORAGE_KEYS.watches, [watch])
    const file = await encryptBackup(collectBackup(), 'correct horse battery', '2026-01-01T00:00:00.000Z')
    localStorage.clear()
    writeJSON(STORAGE_KEYS.alertState, { legacy: { lastSentAt: 1, armed: false } })
    await signInAsGuest()
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await userEvent.upload(screen.getByLabelText('Backup file'), new File([file], 'b.json', { type: 'application/json' }))
    await userEvent.type(screen.getByLabelText('Backup passphrase'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Open backup' }))
    await userEvent.click(await screen.findByRole('button', { name: /Replace my data/ }))
    expect(await screen.findByText('Backup restored.')).toBeInTheDocument()
    expect(readJSON(STORAGE_KEYS.alertState, {})).not.toHaveProperty('legacy')
    await openPriceAlerts()
    expect(screen.getByTestId('ticker-MSFT')).toBeInTheDocument()
  })

  it('invalidates pending quote requests when a backup is restored', async () => {
    const restoredWatch = { ...watch, symbol: 'AAPL' }
    writeJSON(STORAGE_KEYS.watches, [restoredWatch])
    const file = await encryptBackup(collectBackup(), 'correct horse battery', '2026-01-01T00:00:00.000Z')
    localStorage.clear()
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const pending: Array<(value: { ok: boolean; json: () => Promise<unknown> }) => void> = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      pending.push(resolve)
    })))

    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(pending).toHaveLength(1))
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await userEvent.upload(screen.getByLabelText('Backup file'), new File([file], 'b.json', { type: 'application/json' }))
    await userEvent.type(screen.getByLabelText('Backup passphrase'), 'correct horse battery')
    await userEvent.click(screen.getByRole('button', { name: 'Open backup' }))
    await userEvent.click(await screen.findByRole('button', { name: /Replace my data/ }))
    await waitFor(() => expect(pending).toHaveLength(2))
    await openPriceAlerts()

    await act(async () => {
      pending[0]({
        ok: true,
        json: async () => ({ price: 120, previousClose: 100, series: [100, 120] }),
      })
      await Promise.resolve()
    })

    expect(readJSON(STORAGE_KEYS.lastQuotes, {})).toEqual({})
    expect(screen.getByTestId('ticker-AAPL')).toHaveTextContent('Loading quote')
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('wipes the stored watchlist on sign out', async () => {
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'google' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(screen.getByRole('heading', { name: /Track every move/ })).toBeInTheDocument()
    expect(localStorage.getItem(STORAGE_KEYS.watches)).toBeNull()
  })

  it('completes a redirect sign-in from the url fragment', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'google-id')
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: /Google/ }))
    const authorizeUrl = vi.mocked(navigate).mock.calls.at(-1)![0]
    const params = new URL(authorizeUrl).searchParams
    const nonce = params.get('nonce')
    const state = params.get('state')
    cleanup()

    const payload = btoa(
      JSON.stringify({
        sub: 'abc',
        name: 'Grace',
        nonce,
        iss: 'https://accounts.google.com',
        aud: 'google-id',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).replace(/=+$/, '')
    window.location.hash = `#id_token=header.${payload}.sig&state=${state}`
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: /Get started/ }))
    expect(screen.getByTestId('current-user')).toHaveTextContent('Grace')
    vi.unstubAllEnvs()
  })

  it('adds and removes a ticker', async () => {
    await signInAsGuest()
    await openPriceAlerts()
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))

    const card = await screen.findByTestId('ticker-MSFT')
    expect(card).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    expect(screen.queryByTestId('ticker-MSFT')).toBeNull()
    expect(screen.getByTestId('watchlist-empty')).toBeInTheDocument()
  })

  it('clears a removed watch quote before it is added again', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    vi.stubGlobal('fetch', vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ price: 120, previousClose: 100, series: [100, 120] }),
      })
      .mockImplementationOnce(() => new Promise(() => {})))
    await signInAsGuest()
    await openPriceAlerts()
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    await screen.findByText(/120\.00/)
    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    expect(await screen.findByTestId('ticker-MSFT')).toHaveTextContent('Loading quote')
  })

  it('does not persist a quote request superseded by watchlist changes', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    let resolveFetch!: (value: { ok: boolean; json: () => Promise<unknown> }) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
      resolveFetch = resolve
    })))
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(fetch).toHaveBeenCalled())

    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    await act(async () => {
      resolveFetch({
        ok: true,
        json: async () => ({ price: 120, previousClose: 100, series: [100, 120] }),
      })
      await Promise.resolve()
    })

    expect(readJSON(STORAGE_KEYS.lastQuotes, {})).toEqual({})
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('ignores quote results after unmount', async () => {
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    const { unmount } = render(<App />)
    unmount()
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId('ticker-MSFT')).toBeNull()
  })

  it('toggles the dark theme', async () => {
    await signInAsGuest()
    expect(document.documentElement.dataset.theme).toBe('light')
    await userEvent.click(screen.getByTestId('theme-toggle'))
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('logs out back to the login screen', async () => {
    await signInAsGuest()
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
    expect(localStorage.getItem(STORAGE_KEYS.user)).toBeNull()
  })

  it('redirects to the identity provider when configured', async () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'google-id')
    render(<App />)
    await userEvent.click(screen.getByRole('button', { name: /Google/ }))
    expect(navigate).toHaveBeenCalledWith(expect.stringContaining('accounts.google.com'))
    expect(screen.queryByTestId('current-user')).toBeNull()
    vi.unstubAllEnvs()
  })

  it('refreshes quotes on an interval', async () => {
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    vi.useFakeTimers()
    await act(async () => {
      render(<App />)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Price Alerts' }))
    const before = screen.getByTestId('ticker-MSFT').textContent
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000)
    })
    expect(screen.getByTestId('ticker-MSFT').textContent).not.toBe(before)
  })

  it('delivers a triggered alert to the configured webhook once', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Sent'))
    const calls = fetchMock.mock.calls.length
    await act(async () => {
      await Promise.resolve()
    })
    expect(fetchMock.mock.calls.length).toBe(calls)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('does not repeat an alert after a reload', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    const fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    const first = render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Sent'))
    first.unmount()
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Held'))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('ignores a delivery that finishes after sign out', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    let finish = (_value: { ok: boolean }) => {}
    const fetchMock = vi.fn(() => new Promise<{ ok: boolean }>((resolve) => (finish = resolve)))
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await act(async () => finish({ ok: true }))
    expect(localStorage.getItem(STORAGE_KEYS.alertState)).toBeNull()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })
})
