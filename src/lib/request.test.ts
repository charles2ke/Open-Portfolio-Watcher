import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchWithTimeout, REQUEST_TIMEOUT_MS } from './request'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('fetchWithTimeout', () => {
  it('aborts requests that exceed the timeout', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const request = fetchWithTimeout('https://api.example/quote')
    const rejection = expect(request).rejects.toThrow('Aborted')
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    await rejection
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true)
  })

  it('clears the timeout after the request settles', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }))

    await fetchWithTimeout('https://api.example/quote')

    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the timeout active while a response body is consumed', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        Promise.resolve({
          json: () =>
            new Promise((_resolve, reject) => {
              init?.signal?.addEventListener('abort', () =>
                reject(new DOMException('Aborted', 'AbortError')),
              )
            }),
        } as Response),
    )
    vi.stubGlobal('fetch', fetchMock)

    const request = fetchWithTimeout('https://api.example/quote', {}, (response) => response.json())
    const rejection = expect(request).rejects.toThrow('Aborted')
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    await rejection
  })
})
