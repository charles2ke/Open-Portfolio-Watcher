import type { Quote } from './types'
import { STORAGE_KEYS, readJSON, writeJSON } from './storage'
import { percentChange, roundTo } from './numbers'
import { resolveQuoteSource } from './quoteProviders'

export { percentChange, roundTo }

const POINTS = 40

/** Deterministic hash so a symbol always renders the same demo series. */
export function hashSymbol(symbol: string): number {
  let hash = 2166136261
  for (const char of symbol.toUpperCase()) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash)
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function normalizeSymbol(symbol: string): string {
  return symbol.trim().toUpperCase()
}

export function isValidSymbol(symbol: string): boolean {
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(normalizeSymbol(symbol))
}

/** Builds a reproducible price series for a symbol (used as offline data). */
export function syntheticQuote(symbol: string, seedOffset = 0): Quote {
  const normalized = normalizeSymbol(symbol)
  const random = mulberry32(hashSymbol(normalized) + seedOffset)
  const base = 20 + (hashSymbol(normalized) % 480)
  const series: number[] = []
  let price = base
  for (let i = 0; i < POINTS; i += 1) {
    price = Math.max(1, price * (1 + (random() - 0.5) * 0.035))
    series.push(roundTo(price))
  }
  const previousClose = series[0]
  const last = series[series.length - 1]
  return {
    symbol: normalized,
    price: last,
    previousClose,
    changePercent: roundTo(percentChange(previousClose, last)),
    currency: 'USD',
    series,
  }
}

/** Quote from the configured integration, or `null` when there is none or it fails. */
export async function fetchLiveQuote(symbol: string): Promise<Quote | null> {
  const normalized = normalizeSymbol(symbol)
  const source = resolveQuoteSource(import.meta.env as Record<string, string | undefined>)
  if (!source) return null
  try {
    const response = await fetch(source.url(normalized))
    return response.ok ? source.parse(await response.json(), normalized) : null
  } catch {
    return null
  }
}

interface KnownQuote {
  quote: Quote
  /** When it was received (epoch milliseconds). */
  at: number
}

/**
 * Fetches a quote from the configured market data integration (Finnhub, Alpha
 * Vantage or a self-hosted quote API). Without one it returns the deterministic
 * synthetic series. When a configured integration fails it returns the last
 * known price, or the synthetic series, marked as a `fallback` so that it is
 * labelled and never triggers an alert.
 */
export async function fetchQuote(
  symbol: string,
  seedOffset = 0,
  isActive: () => boolean = () => readJSON(STORAGE_KEYS.user, null) !== null,
): Promise<Quote> {
  const live = await fetchLiveQuote(symbol)
  if (live) {
    if (isActive()) {
      const known = readJSON<Record<string, KnownQuote>>(STORAGE_KEYS.lastQuotes, {})
      writeJSON(STORAGE_KEYS.lastQuotes, { ...known, [live.symbol]: { quote: live, at: Date.now() } })
    }
    return live
  }
  const synthetic = syntheticQuote(symbol, seedOffset)
  if (!resolveQuoteSource(import.meta.env as Record<string, string | undefined>)) return synthetic
  const last = readJSON<Record<string, KnownQuote | undefined>>(STORAGE_KEYS.lastQuotes, {})[synthetic.symbol]
  return last
    ? { ...last.quote, fallback: `Stale: last known price from ${new Date(last.at).toLocaleString()}.` }
    : { ...synthetic, fallback: 'Simulated price: the quote provider could not be reached.' }
}

/** Converts a price series into an SVG polyline path within a viewbox. */
export function buildSparklinePath(series: number[], width: number, height: number): string {
  if (series.length === 0) return ''
  const min = Math.min(...series)
  const max = Math.max(...series)
  const span = max - min || 1
  const step = series.length > 1 ? width / (series.length - 1) : 0
  return series
    .map((value, index) => {
      const x = roundTo(index * step, 2)
      const y = roundTo(height - ((value - min) / span) * height, 2)
      return `${x},${y}`
    })
    .join(' ')
}
