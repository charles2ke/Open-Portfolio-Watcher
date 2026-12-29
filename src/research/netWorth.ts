import { roundTo } from '../lib/numbers'
import { actionAffectedTickers, baseCurrency, DEFAULT_CURRENCY, isCorporateAction, isIsoDate } from './ledger'
import { DATA_PROVIDER, getCompany } from './universe'
import type { ManualPrice, Portfolio } from './types'

/** Net worth across accounts, other assets and liabilities, in one currency. */

export interface NetWorthItem {
  id: string
  name: string
  kind: 'asset' | 'liability'
  value: number
  currency: string
}

export interface NetWorthSettings {
  currency: string
  /** Units of `currency` per unit of each foreign currency, entered by the user. */
  rates: Record<string, number>
  items: NetWorthItem[]
}

export const DEFAULT_NET_WORTH: NetWorthSettings = { currency: DEFAULT_CURRENCY, rates: {}, items: [] }

export interface NetWorthLine {
  key: string
  account: string
  name: string
  kind: 'holding' | 'cash' | 'asset' | 'liability'
  currency: string
  /** Value in its own currency, or `null` without a price. */
  value: number | null
  /** Signed value in the reporting currency, or `null` when it cannot be converted. */
  converted: number | null
  source: string
}

export interface NetWorth {
  lines: NetWorthLine[]
  assets: number
  liabilities: number
  total: number
  /** What is missing; when not empty the totals are partial. */
  missing: string[]
}

/**
 * Current price of a holding: the user's own entry first, then the sample
 * dataset. Anything else is `null`; no price is ever simulated here.
 */
export function holdingPrice(portfolio: Portfolio, ticker: string): ManualPrice | null {
  const manual = portfolio.prices?.[ticker]
  if (manual) return manual
  const company = getCompany(ticker)
  if (!company) return null
  const last = company.prices[company.prices.length - 1]
  return { price: last.close, currency: company.security.currency, asOf: last.date, source: DATA_PROVIDER }
}

/** Uses dated, post-action manual prices; sample fallback is withheld for affected surviving lots. */
export function holdingValuationPrice(
  portfolio: Portfolio,
  ticker: string,
  actionAffected: ReadonlySet<string>,
): ManualPrice | null {
  const manual = portfolio.prices?.[ticker]
  if (manual) {
    if (!actionAffected.has(ticker)) return manual
    const actionDate = portfolio.transactions.reduce<string | null>((latest, transaction) =>
      isCorporateAction(transaction.type) &&
      (transaction.ticker === ticker || transaction.newTicker === ticker) &&
      (latest === null || transaction.date > latest)
        ? transaction.date
        : latest, null)
    return actionDate !== null && isIsoDate(actionDate) &&
      isIsoDate(manual.asOf) && manual.asOf >= actionDate
      ? manual
      : null
  }
  return actionAffected.has(ticker) ? null : holdingPrice(portfolio, ticker)
}

export function rateTo(settings: NetWorthSettings, currency: string): number | null {
  return currency === settings.currency ? 1 : (settings.rates[currency] ?? null)
}

/** Converts between any two currencies through the reporting currency. */
export function convert(settings: NetWorthSettings, value: number, from: string, to: string): number | null {
  if (from === to) return value
  const source = rateTo(settings, from)
  const target = rateTo(settings, to)
  return source === null || target === null ? null : (value * source) / target
}

export function computeNetWorth(portfolios: Portfolio[], settings: NetWorthSettings): NetWorth {
  const missing = new Set<string>()
  const line = (
    entry: Omit<NetWorthLine, 'converted'>,
  ): NetWorthLine => {
    const rate = rateTo(settings, entry.currency)
    if (entry.value === null) missing.add(`No price for ${entry.name}`)
    else if (entry.value !== 0 && rate === null) missing.add(`No ${entry.currency} to ${settings.currency} exchange rate`)
    const sign = entry.kind === 'liability' ? -1 : 1
    const converted = entry.value === 0 ? 0
      : entry.value === null || rate === null ? null
      : roundTo(entry.value * rate * sign)
    return {
      ...entry,
      converted,
    }
  }
  const lines = [
    ...portfolios.flatMap((portfolio) => {
      const affected = actionAffectedTickers(portfolio)
      return [
        ...portfolio.positions.map(({ ticker, quantity }) => {
          const price = holdingValuationPrice(portfolio, ticker, affected)
          return line({
            key: `${portfolio.id}-${ticker}`,
            account: portfolio.name,
            name: ticker,
            kind: 'holding',
            currency: price?.currency ?? baseCurrency(portfolio),
            value: price === null ? null : roundTo(price.price * quantity),
            source: price === null ? 'Not available' : `${price.source}, ${price.asOf || 'date unknown'}`,
          })
        }),
        line({
          key: `${portfolio.id}-cash`,
          account: portfolio.name,
          name: 'Cash',
          kind: portfolio.cash < 0 ? 'liability' : 'cash',
          currency: baseCurrency(portfolio),
          value: Math.abs(portfolio.cash),
          source: 'Entered by you',
        }),
      ]
    }),
    ...settings.items.map((item) =>
      line({
        key: item.id,
        account: 'Other',
        name: item.name,
        kind: item.kind,
        currency: item.currency,
        value: item.value,
        source: 'Entered by you',
      }),
    ),
  ]
  const sum = (liability: boolean) =>
    roundTo(
      lines
        .filter((entry) => (entry.kind === 'liability') === liability)
        .reduce((total, entry) => total + (entry.converted ?? 0), 0),
    )
  const assets = sum(false)
  const liabilities = 0 - sum(true)
  return { lines, assets, liabilities, total: roundTo(assets - liabilities), missing: [...missing] }
}
