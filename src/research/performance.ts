import { roundTo } from '../lib/numbers'
import {
  baseCurrency,
  cashEffect,
  isCorporateAction,
  lotPositions,
  openingBalances,
  replayLedger,
  sortTransactions,
  unreconciledTickers,
} from './ledger'
import { convert, holdingPrice } from './netWorth'
import { AS_OF, getCompany } from './universe'
import type { NetWorthSettings } from './netWorth'
import type { Portfolio, Position } from './types'

/**
 * Return measurement for the invested part of an account. Purchases are money
 * in; sales and dividends are money out. A cash balance is not included. When
 * a price or exchange rate is missing, an endpoint price is not dated at the
 * valuation date, or a sample price does not reflect a recorded corporate
 * action, the affected result is `null` and `reasons` explains why.
 */

export interface CashFlow {
  date: string
  /** Negative when money goes into the investments, positive when it comes out. */
  amount: number
}

export interface Performance {
  start: string | null
  end: string
  startValue: number | null
  endValue: number | null
  invested: number
  withdrawn: number
  gain: number | null
  /** Percentages. TWR and Modified Dietz cover the period; MWR is annualised. */
  timeWeighted: number | null
  moneyWeighted: number | null
  modifiedDietz: number | null
  reasons: string[]
}

const DAY = 86_400_000

function days(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / DAY
}

function groupCashFlows(flows: CashFlow[]): CashFlow[] {
  const amounts = new Map<string, number>()
  for (const flow of flows) amounts.set(flow.date, (amounts.get(flow.date) ?? 0) + flow.amount)
  return [...amounts.entries()]
    .map(([date, amount]) => ({ date, amount }))
    .filter(({ amount }) => amount !== 0)
    .sort((a, b) => a.date.localeCompare(b.date))
}

function signChanges(flows: CashFlow[]): number {
  return flows.slice(1).reduce(
    (count, flow, index) => count + (Math.sign(flow.amount) !== Math.sign(flows[index].amount) ? 1 : 0),
    0,
  )
}

/** Annualised IRR as a decimal, or `null` if no unique solution can be established. */
export function xirr(flows: CashFlow[]): number | null {
  if (flows.some((flow) => !Number.isFinite(flow.amount) || !Number.isFinite(Date.parse(flow.date)))) return null
  const grouped = groupCashFlows(flows)
  if (grouped.some((flow) => !Number.isFinite(flow.amount)) || signChanges(grouped) !== 1) return null
  const start = grouped[0].date
  const value = (rate: number) =>
    grouped.reduce((sum, flow) => sum + flow.amount / (1 + rate) ** (days(start, flow.date) / 365), 0)
  const grid = [-0.9999, -0.9, -0.5, 0, 0.5, 1, 5, 20, 100, 1000]
  const index = grid.findIndex((rate, at) => at > 0 && value(grid[at - 1]) * value(rate) <= 0)
  if (index < 0) return null
  let low = grid[index - 1]
  let high = grid[index]
  for (let step = 0; step < 100; step += 1) {
    const middle = (low + high) / 2
    if (value(low) * value(middle) <= 0) high = middle
    else low = middle
  }
  return (low + high) / 2
}

/** Last sample close on or before a date. Real securities have no price history here. */
export function closeOn(ticker: string, date: string): number | null {
  return getCompany(ticker)?.prices.findLast((point) => point.date <= date)?.close ?? null
}

function valueOf(positions: Position[], price: (ticker: string) => number | null): number | null {
  let total = 0
  for (const position of positions) {
    const each = price(position.ticker)
    if (each === null) return null
    total += each * position.quantity
  }
  return total
}

/** Chains daily returns, treating each day's flows as arriving at the close. */
function timeWeightedReturn(
  portfolio: Portfolio,
  openings: Position[],
  flows: CashFlow[],
  dividendDates: Set<string>,
  end: string,
  endValue: number,
): number | 'missing-price' | 'unattributable-dividend' {
  const base = baseCurrency(portfolio)
  const heldAfter = (date: string) =>
    lotPositions(
      replayLedger(
        portfolio.transactions.filter((transaction) => transaction.date <= date),
        { method: 'fifo', base, openings },
      ).lots,
    )
  const dates = [...new Set(flows.map((flow) => flow.date))]
  let previous = 0
  let growth = 1
  for (const [index, date] of dates.entries()) {
    // A distribution without preceding invested value cannot be chained reliably.
    if (previous === 0 && dividendDates.has(date)) return 'unattributable-dividend'
    const value = valueOf(heldAfter(date), (ticker) => closeOn(ticker, date))
    if (value === null) return 'missing-price'
    const added = -flows.filter((flow) => flow.date === date).reduce((sum, flow) => sum + flow.amount, 0)
    if (index > 0 && previous > 0) growth *= (value - added) / previous
    else if (added > 0) growth *= value / added
    previous = value
  }
  if (dates[dates.length - 1] < end && previous > 0) growth *= endValue / previous
  return growth - 1
}

/**
 * Sample prices stop at `AS_OF`, so an account held only in sample securities,
 * with no later activity, is measured up to that close. Others use `today`.
 */
export function valuationDate(portfolio: Portfolio, today: string): string {
  const held = portfolio.positions.filter(({ quantity }) => quantity !== 0)
  const sampleOnly = held.length > 0 && held.every(
    ({ ticker }) => getCompany(ticker) !== undefined && portfolio.prices?.[ticker] === undefined,
  )
  const laterActivity = portfolio.transactions.some(
    ({ date, type }) => date > AS_OF && type !== 'deposit' && type !== 'withdrawal',
  )
  return sampleOnly && !laterActivity && today > AS_OF ? AS_OF : today
}

export function measurePerformance(portfolio: Portfolio, settings: NetWorthSettings, end: string): Performance {
  const base = baseCurrency(portfolio)
  const reasons: string[] = []
  const openings = openingBalances(portfolio)
  const transactions = sortTransactions(portfolio.transactions).filter((entry) => entry.date <= end)
  const activity = transactions.filter(
    (entry) => !isCorporateAction(entry.type) && entry.type !== 'deposit' && entry.type !== 'withdrawal',
  )
  const firstClose = openings.length > 0 ? getCompany(openings[0].ticker)?.prices[0]?.date : undefined
  const start = openings.length > 0
    ? transactions[0]?.date ?? firstClose ?? null
    : activity[0]?.date ?? null
  const hasFutureActivity = portfolio.transactions.some(
    (entry) => entry.date > end && (entry.type === 'buy' || entry.type === 'sell' || isCorporateAction(entry.type)),
  )

  const priceNow = (ticker: string) => {
    const price = holdingPrice(portfolio, ticker)
    const converted = price && convert(settings, price.price, price.currency, base)
    if (converted === null) reasons.push(`${ticker} has no current price in ${base}.`)
    return converted
  }
  const endpointPriceIssues = portfolio.positions.flatMap(({ ticker, quantity }) => {
    if (quantity === 0) return []
    const price = holdingPrice(portfolio, ticker)
    if (price === null || price.asOf === end) return []
    const timing = price.asOf === '' ? 'undated' as const : price.asOf < end ? 'stale' as const : 'future-dated' as const
    return [{ ticker, asOf: price.asOf || 'unknown', timing }]
  })
  if (endpointPriceIssues.length > 0) {
    reasons.push(
      `Returns are not available because endpoint prices do not match ${end}: ${endpointPriceIssues
        .map(({ ticker, asOf, timing }) => `${ticker} ${timing} (as of ${asOf})`)
        .join(', ')}.`,
    )
  }
  const actionTickers = new Set<string>()
  const replayedAtEnd = replayLedger(transactions, { method: 'fifo', base, openings, actionAffectedTickers: actionTickers })
  const actionPriceIssues = portfolio.positions
    .filter(({ ticker, quantity }) => quantity !== 0 && actionTickers.has(ticker)
      && portfolio.prices?.[ticker] === undefined && getCompany(ticker) !== undefined)
    .map(({ ticker }) => ticker)
  if (actionPriceIssues.length > 0) {
    reasons.push(
      `Performance is not available because sample endpoint prices do not reflect recorded corporate actions for ${actionPriceIssues.join(', ')}; enter action-consistent prices dated ${end}.`,
    )
  }
  const hasFutureEndpointPrice = endpointPriceIssues.some(({ timing }) => timing === 'future-dated')
  const endValuation = hasFutureActivity ? null : valueOf(portfolio.positions, priceNow)
  const rawEnd = hasFutureEndpointPrice || actionPriceIssues.length > 0 ? null : endValuation
  if (hasFutureActivity) {
    reasons.push(`Transactions dated after ${end} are excluded; performance is not available until the valuation date catches up.`)
  }
  const flows: CashFlow[] = []
  const dividendDates = new Set<string>()
  let unknownFlow = false
  for (const entry of activity) {
    const amount = cashEffect(entry, base)
    if (amount === null) unknownFlow = true
    else {
      flows.push({ date: entry.date, amount })
      if (entry.type === 'dividend' && amount !== 0) dividendDates.add(entry.date)
    }
  }
  if (unknownFlow) reasons.push(`Some transactions have no exchange rate to ${base}.`)

  // Opening shares have no purchase record, so they enter at their value on the first day.
  let startValue: number | null = 0
  if (openings.length > 0) {
    startValue = valueOf(openings, (ticker) => {
      const company = getCompany(ticker)
      const close = start === null || company?.security.currency !== base ? null : closeOn(ticker, start)
      if (close === null) reasons.push(`${ticker} was held before the recorded history and its starting value is not known.`)
      return close
    })
  }
  const invested = roundTo(-flows.filter((flow) => flow.amount < 0).reduce((sum, flow) => sum + flow.amount, 0))
  const withdrawn = roundTo(flows.filter((flow) => flow.amount > 0).reduce((sum, flow) => sum + flow.amount, 0))
  const result: Performance = {
    start,
    end,
    startValue: startValue === null ? null : roundTo(startValue),
    endValue: rawEnd === null ? null : roundTo(rawEnd),
    invested,
    withdrawn,
    gain: null,
    timeWeighted: null,
    moneyWeighted: null,
    modifiedDietz: null,
    reasons,
  }
  if (start === null) {
    reasons.push('No transactions or priced holdings are recorded yet.')
    return result
  }
  const { lots } = replayedAtEnd
  const missingAcquisition = replayedAtEnd.issues.some((issue) =>
    issue.includes('more shares were sold than the history shows as bought'),
  )
  if (missingAcquisition) {
    reasons.push('The sale includes shares with no acquisition history; gain and returns are not available.')
  }
  const edited = unreconciledTickers(portfolio, lots)
  if (edited.length > 0) {
    reasons.push(`The positions of ${edited.join(', ')} do not match the recorded transactions.`)
  }
  if (
    rawEnd === null
    || startValue === null
    || unknownFlow
    || missingAcquisition
    || edited.length > 0
    || endpointPriceIssues.length > 0
  ) return result

  result.gain = roundTo(rawEnd + withdrawn - invested - startValue)
  const all = startValue > 0 ? [{ date: start, amount: -startValue }, ...flows] : flows
  const irrFlows = [...all, { date: end, amount: rawEnd }]
  const rate = xirr(irrFlows)
  result.moneyWeighted = rate === null ? null : roundTo(rate * 100)
  if (rate === null) {
    reasons.push(signChanges(groupCashFlows(irrFlows)) > 1
      ? 'Money-weighted return is not available because cash flows change direction more than once, so a unique IRR cannot be established.'
      : 'Money-weighted return is not available because an IRR could not be determined within the supported range.')
  }
  const period = days(start, end)
  const average = all.reduce((sum, flow) => sum - flow.amount * (days(flow.date, end) / period), 0)
  if (period > 0 && average > 0) result.modifiedDietz = roundTo((result.gain / average) * 100)

  const tickers = [...new Set([...openings, ...transactions, ...portfolio.positions].map((entry) => entry.ticker))]
    .filter((ticker) => ticker !== '')
  const unsupported = tickers.filter(
    (ticker) => getCompany(ticker)?.security.currency !== base || portfolio.prices?.[ticker] !== undefined,
  )
  if (unsupported.length > 0) {
    reasons.push(`Time-weighted return needs daily prices in ${base}, which are not available for ${unsupported.join(', ')}.`)
  } else if (transactions.some((entry) => isCorporateAction(entry.type))) {
    reasons.push('Time-weighted return is not available after a corporate action, because the sample prices do not include it.')
  } else {
    const twr = timeWeightedReturn(portfolio, openings, all, dividendDates, end, rawEnd)
    if (twr === 'missing-price') reasons.push('Time-weighted return needs prices from before the sample price history begins.')
    else if (twr === 'unattributable-dividend') {
      reasons.push('Time-weighted return is not available for dividends received without a preceding invested value, such as on the first day or after full liquidation.')
    } else result.timeWeighted = roundTo(twr * 100)
  }
  return result
}
