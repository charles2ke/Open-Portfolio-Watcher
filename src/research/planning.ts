import { roundTo } from '../lib/numbers'
import { dividendPortfolio, dividendSummary } from './dividends'
import { buildHoldings, concentration, riskMetrics } from './risk'
import { getCompany } from './universe'
import { actionAffectedTickers, baseCurrency } from './ledger'
import { holdingValuationPrice } from './netWorth'
import type { Portfolio, Position } from './types'

/** Forward-looking helpers on the sample dataset: income calendar and trade preview. */

export interface IncomeEvent {
  key: string
  /** Estimated ex-dividend date. */
  date: string
  ticker: string
  amount: number
  currency: string
}

/** Adds months, clamping to the end of shorter months (31 Jan + 1 = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

/**
 * Projects the next 12 months of dividends by repeating the last known
 * ex-dividend date and amount. Holdings without dividend data or with a
 * corporate-action-affected position are not included.
 */
export function incomeCalendar(
  positions: Position[],
  today: string,
  actionAffected: ReadonlySet<string> = new Set(),
): IncomeEvent[] {
  const until = addMonths(today, 12)
  const events: IncomeEvent[] = []
  for (const { ticker, quantity } of positions) {
    if (actionAffected.has(ticker)) continue
    const summary = dividendSummary(ticker)
    const company = getCompany(ticker)
    if (!summary || !company) continue
    const interval = 12 / summary.paymentsPerYear
    const known = summary.exDividendDate
    const elapsed = (Number(today.slice(0, 4)) - Number(known.slice(0, 4))) * 12
    // Start a year early so no payment is missed, whatever the month offset.
    let step = Math.floor((elapsed - 12) / interval)
    for (let date = addMonths(known, step * interval); date < until; ) {
      if (date >= today) {
        events.push({
          key: `${ticker}-${date}`,
          date,
          ticker,
          amount: roundTo((summary.annualDividend / summary.paymentsPerYear) * quantity),
          currency: company.security.currency,
        })
      }
      step += 1
      date = addMonths(known, step * interval)
    }
  }
  return events.sort((a, b) => a.date.localeCompare(b.date) || a.ticker.localeCompare(b.ticker))
}

export interface PortfolioSnapshot {
  totalValue: number
  cash: number
  positionWeight: number
  largestPosition: number
  volatility: number
  beta: number
  annualIncome: number
}

function snapshot(positions: Position[], cash: number, ticker: string, currency: string): PortfolioSnapshot {
  const holdings = buildHoldings(positions, cash, currency)
  const risk = riskMetrics(holdings)
  const securities = holdings.filter((holding) => holding.ticker !== 'CASH')
  return {
    totalValue: roundTo(holdings.reduce((sum, holding) => sum + holding.value, 0)),
    cash,
    positionWeight: roundTo((securities.find((holding) => holding.ticker === ticker)?.weight ?? 0) * 100),
    largestPosition: concentration(holdings).topPositionPercent,
    volatility: risk.annualVolatility,
    beta: risk.beta,
    annualIncome: dividendPortfolio(securities).annualIncome,
  }
}

export type TradePreview = { before: PortfolioSnapshot; after: PortfolioSnapshot; cost: number } | { error: string }

/** Previews a hypothetical trade at the last sample price without recording it. */
export function previewTrade(
  portfolio: Portfolio,
  trade: { ticker: string; side: 'buy' | 'sell'; quantity: number },
): TradePreview {
  const company = getCompany(trade.ticker)
  if (!company) return { error: 'Trade previews need a ticker from the sample dataset.' }
  const base = baseCurrency(portfolio)
  if (company.security.currency !== base) {
    return { error: `Trade previews support only holdings in the account currency (${base}); ${trade.ticker.trim().toUpperCase()} is in ${company.security.currency}.` }
  }
  const actionAffected = actionAffectedTickers(portfolio)
  const unsupported = portfolio.positions
    .map((position) => position.ticker)
    .filter((ticker) => {
      const holding = getCompany(ticker)
      return portfolio.prices?.[ticker] !== undefined || !holding ||
        holding.security.currency !== base ||
        holdingValuationPrice(portfolio, ticker, actionAffected) === null
    })
  if (unsupported.length > 0) {
    return { error: `Trade previews cannot mix currencies or unpriced holdings: ${[...new Set(unsupported)].join(', ')}.` }
  }
  if (!(trade.quantity > 0)) return { error: 'Enter a quantity greater than 0.' }
  const { ticker } = company.security
  const held = portfolio.positions.find((position) => position.ticker === ticker)?.quantity ?? 0
  if (trade.side === 'sell' && trade.quantity > held) return { error: `You hold ${held} shares of ${ticker}.` }
  const change = trade.side === 'buy' ? trade.quantity : -trade.quantity
  const cost = roundTo(change * company.prices[company.prices.length - 1].close)
  if (trade.side === 'buy' && cost > portfolio.cash) {
    return { error: `This trade needs ${cost} in cash and the account has ${portfolio.cash}.` }
  }
  const positions = [
    ...portfolio.positions.filter((position) => position.ticker !== ticker),
    { ticker, quantity: held + change },
  ].filter((position) => position.quantity > 0)
  const before = snapshot(portfolio.positions, portfolio.cash, ticker, base)
  const after = snapshot(positions, roundTo(portfolio.cash - cost), ticker, base)
  if (before.totalValue <= 0 || after.totalValue <= 0) {
    return { error: 'Trade previews require positive net portfolio value for weights and risk estimates.' }
  }
  return {
    before,
    after,
    cost,
  }
}
