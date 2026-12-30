import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { mergeFetchedQuotes } from './lib/quoteMerge'
import { navigate } from './lib/navigation'
import { STORAGE_KEYS, writeJSON } from './lib/storage'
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
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  cleanup()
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
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
    }))
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'google' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    expect(screen.getByTestId('current-user')).toHaveTextContent('Ada')
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('ticker-MSFT')).toBeInTheDocument())
    await waitFor(() => expect(screen.getAllByRole('status').length).toBeGreaterThan(0))
  })

  it('refreshes quotes on an interval', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    let price = 110
    const fetchMock = vi.fn().mockImplementation(async () => ({
      ok: true,
      json: async () => ({ price: price++, previousClose: 100, series: [100, price] }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    vi.useFakeTimers()
    await act(async () => {
      render(<App />)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Price Alerts' }))
    await act(async () => {
      await Promise.resolve()
    })
    const calls = fetchMock.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000)
    })
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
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

  it('keeps the last real quote when a refresh produces fallback data', () => {
    const real = {
      symbol: 'MSFT',
      price: 110,
      previousClose: 100,
      changePercent: 10,
      currency: 'USD',
      series: [100, 110],
    }
    const fallback = { ...real, available: false as const }
    const stale = { ...real, available: false as const, stale: true as const }
    expect(mergeFetchedQuotes({ MSFT: real }, [fallback])).toEqual({ MSFT: stale })
    expect(mergeFetchedQuotes({ MSFT: stale }, [fallback])).toEqual({ MSFT: stale })
    expect(mergeFetchedQuotes({}, [fallback])).toEqual({ MSFT: fallback })
    expect(mergeFetchedQuotes({ MSFT: fallback }, [fallback])).toEqual({ MSFT: fallback })
    const live = { ...real, available: true as const }
    expect(mergeFetchedQuotes({ MSFT: real }, [live])).toEqual({ MSFT: live })
    expect(mergeFetchedQuotes({ MSFT: stale }, [live])).toEqual({ MSFT: live })
  })

  it('does not duplicate an alert while watchlist edits rerun delivery', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    let resolveRelay: ((value: { ok: boolean }) => void) | undefined
    const relayPending = new Promise<{ ok: boolean }>((resolve) => {
      resolveRelay = resolve
    })
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return relayPending
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('relay.example')).length).toBe(1)
    })

    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'AAPL')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))

    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('relay.example'))).toHaveLength(2)
    })
    await act(async () => {
      resolveRelay?.({ ok: true })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Sent'))
    const msftPosts = fetchMock.mock.calls.filter(([, init]) => {
      return init?.method === 'POST' && JSON.parse(String(init.body)).symbol === 'MSFT'
    })
    expect(msftPosts).toHaveLength(1)
  })

  it('separates pending delivery outcomes when a watch destination changes', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const resolveRelays: Array<(value: { ok: boolean }) => void> = []
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return new Promise<{ ok: boolean }>((resolve) => resolveRelays.push(resolve))
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [{ ...watch, dipPercent: 5 }])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(resolveRelays).toHaveLength(1))

    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'other@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    await waitFor(() => expect(resolveRelays).toHaveLength(2))
    const posts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    expect(posts.map(([, init]) => JSON.parse(String(init.body)).destinations)).toEqual([
      ['ada@example.com'],
      ['other@example.com'],
    ])

    await act(async () => {
      resolveRelays[0]({ ok: true })
      await Promise.resolve()
    })
    expect(screen.queryByTestId('alert-status-MSFT')).toBeNull()
    await act(async () => {
      resolveRelays[1]({ ok: false })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Failed'))
  })

  it('waits for a fresh quote before alerting a replacement watch', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    let resolveRefresh: ((value: { ok: boolean; json: () => Promise<object> }) => void) | undefined
    let quoteRequests = 0
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        quoteRequests += 1
        if (quoteRequests > 1) {
          return new Promise((resolve) => { resolveRefresh = resolve })
        }
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return { ok: true }
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [{ ...watch, dipPercent: 5 }])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Sent'))

    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'other@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    await waitFor(() => expect(resolveRefresh).toBeDefined())
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    await act(async () => {
      resolveRefresh?.({
        ok: true,
        json: async () => ({ price: 100, previousClose: 100, series: [100, 100] }),
      })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByTestId('ticker-MSFT')).toHaveTextContent('100.00'))
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  })

  it('reserves duplicate alert keys only once in the same batch', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return { ok: true }
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch, { ...watch, id: 'w2' }])
    render(<App />)
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
    })
  })

  it('does not retry an unconfirmed alert after watchlist reruns', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      throw new DOMException('Aborted', 'AbortError')
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [{ ...watch, dipPercent: 5 }])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Unconfirmed'))

    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    await waitFor(() => {
      expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/MSFT'))).toHaveLength(2)
      expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Unconfirmed')
    })
    expect(screen.getByText(/threshold 5%/)).toBeInTheDocument()

    const msftPosts = fetchMock.mock.calls.filter(([, init]) => {
      return init?.method === 'POST' && JSON.parse(String(init.body)).symbol === 'MSFT'
    })
    expect(msftPosts).toHaveLength(1)
    expect(JSON.parse(String(msftPosts[0][1].body))).toMatchObject({
      symbol: 'MSFT',
      direction: 'dip',
      threshold: 5,
    })
  })

  it('releases skipped alert keys for a later watchlist rerun', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', '')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return { ok: true }
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [watch])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('In-app only'))

    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'AAPL')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))

    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Sent'))
    const msftPosts = fetchMock.mock.calls.filter(([, init]) => {
      return init?.method === 'POST' && JSON.parse(String(init.body)).symbol === 'MSFT'
    })
    expect(msftPosts).toHaveLength(1)
  })

  it('ignores a pending delivery completion from a signed-out session', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const resolveRelays: Array<(value: { ok: boolean }) => void> = []
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return new Promise<{ ok: boolean }>((resolve) => resolveRelays.push(resolve))
    })
    vi.stubGlobal('fetch', fetchMock)
    writeJSON(STORAGE_KEYS.user, { id: '1', name: 'Ada', email: '', provider: 'guest' })
    writeJSON(STORAGE_KEYS.watches, [{ ...watch, dipPercent: 5 }])
    render(<App />)
    await openPriceAlerts()
    await waitFor(() => expect(resolveRelays).toHaveLength(1))

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await userEvent.click(screen.getByRole('button', { name: /guest/i }))
    await userEvent.click(screen.getByRole('button', { name: /Get started/ }))
    await openPriceAlerts()
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    await waitFor(() => expect(resolveRelays).toHaveLength(2))

    await act(async () => {
      resolveRelays[0]({ ok: true })
      await Promise.resolve()
    })
    expect(screen.queryByTestId('alert-status-MSFT')).toBeNull()
    await act(async () => {
      resolveRelays[1]({ ok: false })
      await Promise.resolve()
    })
    await waitFor(() => expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Failed'))
  })

  it('delivers a triggered alert to the configured webhook once', async () => {
    vi.stubEnv('VITE_ALERT_WEBHOOK_URL', 'https://relay.example/alerts')
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (String(url).startsWith('https://api.example/quote/')) {
        return {
          ok: true,
          json: async () => ({ price: 90, previousClose: 100, series: [100, 90] }),
        }
      }
      return { ok: true }
    })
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
})
