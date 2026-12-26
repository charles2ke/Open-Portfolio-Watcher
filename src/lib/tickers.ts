import { normalizeSymbol } from './market'

export interface TickerInfo {
  symbol: string
  name: string
}

/**
 * Bundled directory of widely held US-listed stocks and ETFs used to suggest
 * symbols while typing. It is a convenience list only — any valid symbol can
 * still be added to the watchlist.
 */
export const TICKERS: readonly TickerInfo[] = [
  { symbol: 'AAPL', name: 'Apple Inc.' },
  { symbol: 'ABBV', name: 'AbbVie Inc.' },
  { symbol: 'ADBE', name: 'Adobe Inc.' },
  { symbol: 'AMD', name: 'Advanced Micro Devices, Inc.' },
  { symbol: 'AMZN', name: 'Amazon.com, Inc.' },
  { symbol: 'AVGO', name: 'Broadcom Inc.' },
  { symbol: 'BA', name: 'The Boeing Company' },
  { symbol: 'BAC', name: 'Bank of America Corporation' },
  { symbol: 'BRK.B', name: 'Berkshire Hathaway Inc. Class B' },
  { symbol: 'C', name: 'Citigroup Inc.' },
  { symbol: 'CAT', name: 'Caterpillar Inc.' },
  { symbol: 'COST', name: 'Costco Wholesale Corporation' },
  { symbol: 'CRM', name: 'Salesforce, Inc.' },
  { symbol: 'CSCO', name: 'Cisco Systems, Inc.' },
  { symbol: 'CVX', name: 'Chevron Corporation' },
  { symbol: 'DIS', name: 'The Walt Disney Company' },
  { symbol: 'GE', name: 'GE Aerospace' },
  { symbol: 'GOOG', name: 'Alphabet Inc. Class C' },
  { symbol: 'GOOGL', name: 'Alphabet Inc. Class A' },
  { symbol: 'GS', name: 'The Goldman Sachs Group, Inc.' },
  { symbol: 'HD', name: 'The Home Depot, Inc.' },
  { symbol: 'IBM', name: 'International Business Machines Corporation' },
  { symbol: 'INTC', name: 'Intel Corporation' },
  { symbol: 'JNJ', name: 'Johnson & Johnson' },
  { symbol: 'JPM', name: 'JPMorgan Chase & Co.' },
  { symbol: 'KO', name: 'The Coca-Cola Company' },
  { symbol: 'LLY', name: 'Eli Lilly and Company' },
  { symbol: 'MA', name: 'Mastercard Incorporated' },
  { symbol: 'MCD', name: "McDonald's Corporation" },
  { symbol: 'META', name: 'Meta Platforms, Inc.' },
  { symbol: 'MRK', name: 'Merck & Co., Inc.' },
  { symbol: 'MS', name: 'Morgan Stanley' },
  { symbol: 'MSFT', name: 'Microsoft Corporation' },
  { symbol: 'NFLX', name: 'Netflix, Inc.' },
  { symbol: 'NKE', name: 'NIKE, Inc.' },
  { symbol: 'NVDA', name: 'NVIDIA Corporation' },
  { symbol: 'ORCL', name: 'Oracle Corporation' },
  { symbol: 'PEP', name: 'PepsiCo, Inc.' },
  { symbol: 'PFE', name: 'Pfizer Inc.' },
  { symbol: 'PG', name: 'The Procter & Gamble Company' },
  { symbol: 'PLTR', name: 'Palantir Technologies Inc.' },
  { symbol: 'PYPL', name: 'PayPal Holdings, Inc.' },
  { symbol: 'QCOM', name: 'QUALCOMM Incorporated' },
  { symbol: 'QQQ', name: 'Invesco QQQ Trust' },
  { symbol: 'SBUX', name: 'Starbucks Corporation' },
  { symbol: 'SHOP', name: 'Shopify Inc.' },
  { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust' },
  { symbol: 'T', name: 'AT&T Inc.' },
  { symbol: 'TSLA', name: 'Tesla, Inc.' },
  { symbol: 'TSM', name: 'Taiwan Semiconductor Manufacturing Company Limited' },
  { symbol: 'UBER', name: 'Uber Technologies, Inc.' },
  { symbol: 'UNH', name: 'UnitedHealth Group Incorporated' },
  { symbol: 'V', name: 'Visa Inc.' },
  { symbol: 'VOO', name: 'Vanguard S&P 500 ETF' },
  { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF' },
  { symbol: 'VZ', name: 'Verizon Communications Inc.' },
  { symbol: 'WFC', name: 'Wells Fargo & Company' },
  { symbol: 'WMT', name: 'Walmart Inc.' },
  { symbol: 'XOM', name: 'Exxon Mobil Corporation' },
]

/** Exact symbol matches rank first, then symbol prefix, then name prefix, then any match. */
function rank(ticker: TickerInfo, symbolNeedle: string, nameNeedle: string): number {
  if (ticker.symbol === symbolNeedle) return 0
  if (ticker.symbol.startsWith(symbolNeedle)) return 1
  if (ticker.name.toLowerCase().startsWith(nameNeedle)) return 2
  return 3
}

/**
 * Suggests tickers whose symbol or company name matches `query`, skipping
 * symbols listed in `exclude` (e.g. ones already on the watchlist).
 */
export function suggestTickers(
  query: string,
  exclude: readonly string[] = [],
  limit = 6,
): TickerInfo[] {
  const symbolNeedle = normalizeSymbol(query)
  if (symbolNeedle.length === 0) return []
  const nameNeedle = query.trim().toLowerCase()
  const skip = new Set(exclude.map(normalizeSymbol))
  return TICKERS.filter(
    (ticker) =>
      !skip.has(ticker.symbol) &&
      (ticker.symbol.includes(symbolNeedle) || ticker.name.toLowerCase().includes(nameNeedle)),
  )
    .sort(
      (a, b) =>
        rank(a, symbolNeedle, nameNeedle) - rank(b, symbolNeedle, nameNeedle) ||
        a.symbol.localeCompare(b.symbol),
    )
    .slice(0, limit)
}
