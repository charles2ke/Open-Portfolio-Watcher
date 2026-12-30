import type { Quote } from './types'

export function mergeFetchedQuotes(
  current: Record<string, Quote>,
  results: Quote[],
): Record<string, Quote> {
  const next = { ...current }
  for (const quote of results) {
    const previous = current[quote.symbol]
    if (quote.available === false && previous?.available !== false) {
      if (previous) next[quote.symbol] = previous
      else next[quote.symbol] = quote
    } else {
      next[quote.symbol] = quote
    }
  }
  return next
}
