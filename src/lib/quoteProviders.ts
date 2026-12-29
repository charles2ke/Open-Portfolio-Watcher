import type { Quote } from './types'
import { percentChange, roundTo } from './numbers'
import { isSecureEndpoint } from './endpoints'
import { localDate } from '../research/format'

/** Market data vendors the app can talk to directly from the browser. */
export type QuoteProvider = 'finnhub' | 'alphavantage' | 'custom'

export interface QuoteSource {
  provider: QuoteProvider
  /** Request URL for a single symbol. */
  url: (symbol: string) => string
  /** Maps a vendor payload onto the app's `Quote` shape, or `null` when unusable. */
  parse: (payload: unknown, symbol: string) => Quote | null
}

export function record(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

export function numeric(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function buildQuote(
  symbol: string,
  price: number,
  previousClose: number,
  currency: string | null,
  series: number[],
  asOf: string | null,
): Quote {
  return {
    symbol,
    price,
    previousClose,
    changePercent: roundTo(percentChange(previousClose, price)),
    currency: currency ?? 'USD',
    ...(currency === null ? { currencyAssumed: true } : {}),
    series,
    ...(asOf === null ? {} : { asOf }),
  }
}

/** A calendar date in `YYYY-MM-DD` form, or `null` for anything else. */
function isoDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const time = Date.parse(value)
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value) ? value : null
}

/**
 * Finnhub `/quote` returns the live price (`c`) and the previous close (`pc`)
 * but no intraday series, so the sparkline is drawn from the day's open, low,
 * high and current price.
 */
export function parseFinnhub(payload: unknown, symbol: string): Quote | null {
  const data = record(payload)
  if (!data) return null
  const price = numeric(data.c)
  const previousClose = numeric(data.pc)
  if (price === null || price === 0 || previousClose === null || previousClose === 0) return null
  const series = [previousClose, numeric(data.o), numeric(data.l), numeric(data.h), price]
    .filter((value): value is number => value !== null && value !== 0)
  // `t` is the quote time in Unix seconds.
  const time = numeric(data.t)
  const asOf = time === null || time <= 0 ? null : localDate(new Date(time * 1000))
  return buildQuote(symbol, price, previousClose, null, series, asOf)
}

/**
 * Alpha Vantage `GLOBAL_QUOTE` returns the live price and previous close for a
 * single symbol directly, avoiding the ambiguity of guessing a trading-day
 * boundary from an intraday candle series; the sparkline is built from the
 * day's open, low, high and current price, mirroring the Finnhub adapter.
 */
export function parseAlphaVantage(payload: unknown, symbol: string): Quote | null {
  const data = record(payload)
  if (!data) return null
  const quote = record(data['Global Quote'])
  if (!quote) return null
  const price = numeric(quote['05. price'])
  const previousClose = numeric(quote['08. previous close'])
  if (price === null || previousClose === null) return null
  const series = [
    previousClose,
    numeric(quote['02. open']),
    numeric(quote['04. low']),
    numeric(quote['03. high']),
    price,
  ].filter((value): value is number => value !== null && value !== 0)
  return buildQuote(symbol, price, previousClose, null, series, isoDate(quote['07. latest trading day']))
}

interface CustomPayload {
  price?: unknown
  previousClose?: unknown
  currency?: unknown
  series?: unknown
  asOf?: unknown
}

/** The app's own quote contract, used by `VITE_QUOTE_API_URL` backends. */
export function parseCustom(payload: unknown, symbol: string): Quote | null {
  const data = record(payload) as CustomPayload | null
  if (!data) return null
  const price = typeof data.price === 'number' ? data.price : null
  const series = Array.isArray(data.series)
    ? data.series.filter((value): value is number => typeof value === 'number')
    : []
  if (price === null || series.length === 0) return null
  const previousClose = typeof data.previousClose === 'number' ? data.previousClose : series[0]
  const currency = typeof data.currency === 'string' ? data.currency : null
  return buildQuote(symbol, price, previousClose, currency, series, isoDate(data.asOf))
}

/**
 * Resolves the configured market data integration. `VITE_QUOTE_API_URL` keeps
 * working for self-hosted backends; `VITE_MARKET_PROVIDER` selects a vendor and
 * requires `VITE_MARKET_API_KEY`. Returns `null` in demo mode.
 */
export function resolveQuoteSource(env: Record<string, string | undefined>): QuoteSource | null {
  const apiUrl = env.VITE_QUOTE_API_URL?.trim()
  if (apiUrl && isSecureEndpoint(apiUrl)) {
    return {
      provider: 'custom',
      url: (symbol) => `${apiUrl}${encodeURIComponent(symbol)}`,
      parse: parseCustom,
    }
  }
  const provider = env.VITE_MARKET_PROVIDER?.trim().toLowerCase()
  const apiKey = env.VITE_MARKET_API_KEY
  if (!apiKey) return null
  if (provider === 'finnhub') {
    return {
      provider: 'finnhub',
      url: (symbol) =>
        `https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(apiKey)}`,
      parse: parseFinnhub,
    }
  }
  if (provider === 'alphavantage') {
    return {
      provider: 'alphavantage',
      url: (symbol) =>
        `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`,
      parse: parseAlphaVantage,
    }
  }
  return null
}
