export const REQUEST_TIMEOUT_MS = 10_000

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  consume?: (response: Response) => Promise<unknown> | unknown,
): Promise<unknown> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const response = await fetch(input, { ...init, signal: controller.signal })
    return consume ? await consume(response) : response
  } finally {
    clearTimeout(timeout)
  }
}
