import type { Quote } from './types'

export function mergeFetchedQuotes(
  current: Record<string, Quote>,
  results: Quote[],
): Record<string, Quote> {
  const next = { ...current }
  for (const quote of results) {
    const previous = current[quote.symbol]
    if (quote.available === false && previous && (previous.available !== false || previous.stale)) {
      next[quote.symbol] = { ...previous, available: false, stale: true }
    } else {
      next[quote.symbol] = quote
    }
  }
  return next
}
