import { isValidSymbol } from '../lib/market'
import { roundTo } from '../lib/numbers'
import { getCompany } from './universe'
import type { Portfolio, Position, Transaction, TransactionType } from './types'

/**
 * Transaction ledger: replays recorded activity into tax lots.
 *
 * Amounts are converted to the base currency with the rate stored on each
 * transaction. When a rate or an acquisition cost is unknown the cost is `null`
 * and stays `null` through every later calculation; it is never assumed.
 */

export const DEFAULT_CURRENCY = 'USD'

/** Quantities below this are floating-point residue, not holdings. */
const EPSILON = 1e-9

export type LotMethod = 'fifo' | 'average'

export interface Lot {
  ticker: string
  /** `null` for opening balances and for pooled average-cost lots. */
  acquired: string | null
  quantity: number
  /** Total cost in the base currency, or `null` when it is unknown. */
  cost: number | null
}

export interface RealisedGain {
  id: string
  ticker: string
  acquired: string | null
  disposed: string
  quantity: number
  proceeds: number | null
  cost: number | null
  gain: number | null
}

export interface DividendReceipt {
  id: string
  ticker: string
  date: string
  gross: number | null
  withheld: number | null
  net: number | null
}

export interface LedgerResult {
  lots: Lot[]
  realised: RealisedGain[]
  dividends: DividendReceipt[]
  issues: string[]
}

export const TRANSACTION_LABELS: Record<TransactionType, string> = {
  buy: 'Buy',
  sell: 'Sell',
  dividend: 'Cash dividend',
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  split: 'Stock split',
  'ticker-change': 'Ticker change',
  merger: 'Merger (stock for stock)',
  'spin-off': 'Spin-off',
}

const CORPORATE_ACTIONS: TransactionType[] = ['split', 'ticker-change', 'merger', 'spin-off']

export function isCorporateAction(type: TransactionType): boolean {
  return CORPORATE_ACTIONS.includes(type)
}

export function baseCurrency(portfolio: Portfolio): string {
  return portfolio.currency ?? DEFAULT_CURRENCY
}

/** Older transactions carry no currency: use the security's, then the base. */
export function transactionCurrency(transaction: Transaction, base: string): string {
  return transaction.currency ?? getCompany(transaction.ticker)?.security.currency ?? base
}

/** Base-currency rate of a transaction, or `null` when it was never recorded. */
export function transactionRate(transaction: Transaction, base: string): number | null {
  if (transactionCurrency(transaction, base) === base) return 1
  return transaction.fxRate ?? null
}

/** Signed effect of a transaction on cash, in the base currency. */
export function cashEffect(transaction: Transaction, base: string): number | null {
  if (isCorporateAction(transaction.type)) return 0
  const rate = transactionRate(transaction, base)
  if (rate === null) return null
  const gross = transaction.quantity * transaction.price
  const fee = transaction.fee ?? 0
  const outgoing = transaction.type === 'buy' || transaction.type === 'withdrawal'
  return (outgoing ? -gross - fee : gross - fee) * rate
}

/** True for a real calendar date written as `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function positive(value: number | undefined): boolean {
  return value !== undefined && Number.isFinite(value) && value > 0
}

/** First problem with a transaction, or `null` when it can be recorded. */
export function validateTransaction(transaction: Transaction): string | null {
  const { type } = transaction
  if (!isIsoDate(transaction.date)) return 'Enter a valid date.'
  const cashOnly = type === 'deposit' || type === 'withdrawal'
  if (!cashOnly && !isValidSymbol(transaction.ticker)) return 'Enter a valid ticker symbol.'
  if (transaction.fee !== undefined && !(transaction.fee >= 0)) return 'The fee cannot be negative.'
  if (transaction.currency !== undefined && !/^[A-Z]{3}$/.test(transaction.currency)) {
    return 'Enter a three-letter currency code.'
  }
  if (transaction.fxRate !== undefined && !positive(transaction.fxRate)) {
    return 'The exchange rate must be greater than 0.'
  }
  if (!isCorporateAction(type)) {
    if (!positive(transaction.quantity)) return 'The quantity must be greater than 0.'
    return transaction.price >= 0 && Number.isFinite(transaction.price)
      ? null
      : 'The price cannot be negative.'
  }
  if (type !== 'ticker-change' && !positive(transaction.ratio)) {
    return 'The share ratio must be greater than 0.'
  }
  if (type === 'split') return null
  const next = transaction.newTicker ?? ''
  if (!isValidSymbol(next) || next === transaction.ticker) return 'Enter a different, valid new ticker.'
  const share = transaction.costShare ?? -1
  if (type === 'spin-off' && !(share >= 0 && share <= 1)) {
    return 'Enter the share of cost basis moved to the new security, from 0 to 100%.'
  }
  return null
}

/**
 * Chronological order. On the same day corporate actions come first, because
 * they take effect before trading opens, and purchases precede disposals.
 */
export function sortTransactions(transactions: Transaction[]): Transaction[] {
  const rank = (transaction: Transaction) => {
    if (isCorporateAction(transaction.type)) return 0
    return transaction.type === 'sell' ? 2 : 1
  }
  return [...transactions].sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b))
}

function scaled(cost: number | null, share: number): number | null {
  return cost === null ? null : cost * share
}

/** Replays transactions on top of opening balances into lots, gains and income. */
export function replayLedger(
  transactions: Transaction[],
  options: { method: LotMethod; base: string; openings?: Position[] },
): LedgerResult {
  const { method, base, openings = [] } = options
  let lots: Lot[] = []
  const realised: RealisedGain[] = []
  const dividends: DividendReceipt[] = []
  const issues: string[] = []

  /** FIFO keeps acquisition order; average cost keeps one pool per security. */
  const addLot = (lot: Lot) => {
    const pool = method === 'average' ? lots.find((entry) => entry.ticker === lot.ticker) : undefined
    if (pool) {
      pool.cost = pool.cost === null || lot.cost === null ? null : pool.cost + lot.cost
      pool.quantity += lot.quantity
      return
    }
    lots.push(method === 'average' ? { ...lot, acquired: null } : lot)
    lots.sort((a, b) => (a.acquired ?? '').localeCompare(b.acquired ?? ''))
  }

  const sell = (transaction: Transaction, rate: number | null) => {
    const { id, ticker, date, quantity } = transaction
    const net = quantity * transaction.price - (transaction.fee ?? 0)
    const totalProceeds = rate === null ? null : roundTo(net * rate)
    let allocatedProceeds = 0
    let allocatedQuantity = 0
    const dispose = (acquired: string | null, sold: number, cost: number | null, final: boolean) => {
      let proceeds: number | null
      if (totalProceeds === null) proceeds = null
      else if (final) proceeds = roundTo(totalProceeds - allocatedProceeds)
      else {
        allocatedQuantity += sold
        const cumulativeProceeds = roundTo((totalProceeds * allocatedQuantity) / quantity)
        proceeds = roundTo(cumulativeProceeds - allocatedProceeds)
      }
      if (proceeds !== null) allocatedProceeds = roundTo(allocatedProceeds + proceeds)
      const roundedCost = cost === null ? null : roundTo(cost)
      realised.push({
        id: `${id}-${realised.length}`,
        ticker,
        acquired,
        disposed: date,
        quantity: sold,
        proceeds,
        cost: roundedCost,
        gain: proceeds === null || roundedCost === null ? null : roundTo(proceeds - roundedCost),
      })
    }
    let remaining = quantity
    for (const lot of lots.filter((entry) => entry.ticker === ticker)) {
      if (remaining <= EPSILON) break
      const sold = Math.min(lot.quantity, remaining)
      const cost = scaled(lot.cost, sold / lot.quantity)
      dispose(lot.acquired, sold, cost, remaining - sold <= EPSILON)
      lot.cost = scaled(lot.cost, 1 - sold / lot.quantity)
      lot.quantity -= sold
      remaining -= sold
    }
    if (remaining > EPSILON) {
      dispose(null, remaining, null, true)
      issues.push(
        `${ticker} sale on ${date}: ${roundTo(remaining, 6)} more shares were sold than the history shows as bought, so their cost basis is not available.`,
      )
    }
    lots = lots.filter((lot) => lot.quantity > EPSILON)
  }

  const reorganise = (transaction: Transaction) => {
    const { ticker, type, newTicker = ticker, ratio = 1, costShare = 0 } = transaction
    const affected = lots.filter((lot) => lot.ticker === ticker)
    if (affected.length === 0) {
      issues.push(`${TRANSACTION_LABELS[type]} on ${transaction.date}: no ${ticker} shares were held, so nothing changed.`)
      return
    }
    if (type === 'split') {
      for (const lot of affected) lot.quantity *= ratio
      return
    }
    if (type === 'spin-off') {
      for (const lot of affected) {
        addLot({ ...lot, ticker: newTicker, quantity: lot.quantity * ratio, cost: scaled(lot.cost, costShare) })
        lot.cost = scaled(lot.cost, 1 - costShare)
      }
      return
    }
    lots = lots.filter((lot) => lot.ticker !== ticker)
    for (const lot of affected) addLot({ ...lot, ticker: newTicker, quantity: lot.quantity * ratio })
  }

  for (const opening of openings) {
    addLot({ ticker: opening.ticker, acquired: null, quantity: opening.quantity, cost: null })
  }
  for (const transaction of sortTransactions(transactions)) {
    const { id, ticker, date, type } = transaction
    if (isCorporateAction(type)) {
      reorganise(transaction)
      continue
    }
    if (type === 'deposit' || type === 'withdrawal') continue
    const rate = transactionRate(transaction, base)
    if (rate === null) {
      issues.push(
        `${ticker} ${type} on ${date}: no ${transactionCurrency(transaction, base)} to ${base} exchange rate was recorded.`,
      )
    }
    const gross = transaction.quantity * transaction.price
    const fee = transaction.fee ?? 0
    if (type === 'buy') {
      addLot({ ticker, acquired: date, quantity: transaction.quantity, cost: scaled(rate, gross + fee) })
    } else if (type === 'sell') {
      sell(transaction, rate)
    } else {
      dividends.push({
        id,
        ticker,
        date,
        gross: rate === null ? null : roundTo(gross * rate),
        withheld: rate === null ? null : roundTo(fee * rate),
        net: rate === null ? null : roundTo((gross - fee) * rate),
      })
    }
  }
  return { lots, realised, dividends, issues }
}

/** Share count per security across lots, in first-seen order. */
export function lotPositions(lots: Lot[]): Position[] {
  const totals = new Map<string, number>()
  for (const lot of lots) totals.set(lot.ticker, (totals.get(lot.ticker) ?? 0) + lot.quantity)
  return [...totals].map(([ticker, quantity]) => ({ ticker, quantity: roundTo(quantity, 8) }))
}

function quantityOf(positions: Position[], ticker: string): number {
  return positions.find((position) => position.ticker === ticker)?.quantity ?? 0
}

/**
 * Holdings that no recorded transaction explains. A position edited by hand
 * changes its opening balance; when corporate actions make that ambiguous the
 * stored balance is kept and the tax report flags the difference.
 */
export function openingBalances(portfolio: Portfolio): Position[] {
  const { openings = [], positions, transactions } = portfolio
  const recorded = lotPositions(replayLedger(transactions, { method: 'fifo', base: '', openings }).lots)
  const linked = new Set(
    transactions.flatMap(({ ticker, newTicker }) => (newTicker === undefined ? [] : [ticker, newTicker])),
  )
  const split = new Set(transactions.filter(({ type }) => type === 'split').map(({ ticker }) => ticker))
  return [...new Set([...openings, ...positions].map((position) => position.ticker))]
    .map((ticker) => {
      const opening = quantityOf(openings, ticker)
      const held = quantityOf(positions, ticker)
      const change = held - quantityOf(recorded, ticker)
      if (Math.abs(change) <= 1e-6 || linked.has(ticker)) return { ticker, quantity: opening }
      if (split.has(ticker)) return { ticker, quantity: held === 0 ? 0 : opening }
      return { ticker, quantity: roundTo(opening + change, 8) }
    })
    .filter((position) => position.quantity > EPSILON)
}

/** Adds every ticker a corporate action connects to the given ones. */
function withLinkedTickers(tickers: Set<string>, transactions: Transaction[]): Set<string> {
  const all = new Set(tickers)
  let size: number
  do {
    size = all.size
    for (const { ticker, newTicker } of transactions) {
      if (newTicker !== undefined && (all.has(ticker) || all.has(newTicker))) all.add(ticker).add(newTicker)
    }
  } while (all.size > size)
  return all
}

function reconcileManualPrices(
  prices: NonNullable<Portfolio['prices']>,
  actions: Transaction[],
): Portfolio['prices'] {
  const next = { ...prices }
  for (const action of sortTransactions(actions)) {
    if (!isCorporateAction(action.type)) continue
    const oldPrice = next[action.ticker]
    if (oldPrice === undefined) continue
    if (oldPrice.asOf >= action.date) continue
    if (action.type === 'split') {
      if (action.ratio !== undefined && positive(action.ratio)) {
        next[action.ticker] = { ...oldPrice, price: oldPrice.price / action.ratio }
      }
    } else if (action.type === 'ticker-change') {
      delete next[action.ticker]
      if (action.newTicker !== undefined && next[action.newTicker] === undefined) next[action.newTicker] = oldPrice
    } else if (action.type === 'merger') {
      delete next[action.ticker]
      if (
        action.newTicker !== undefined &&
        next[action.newTicker] === undefined &&
        action.ratio !== undefined && positive(action.ratio)
      ) {
        next[action.newTicker] = { ...oldPrice, price: oldPrice.price / action.ratio }
      }
    } else {
      delete next[action.ticker]
    }
  }
  return Object.keys(next).length === 0 ? undefined : next
}

/**
 * Adds transactions and recalculates positions by replaying the whole history,
 * so an import that predates a recorded split is still adjusted by it. A
 * position that was edited or removed by hand is taken as it stands, together
 * with any security a corporate action links it to, and only the new
 * transactions are applied to them.
 */
export function recordTransactions(portfolio: Portfolio, added: Transaction[]): Portfolio {
  const openings = openingBalances(portfolio)
  const replayed = (transactions: Transaction[], from: Position[]) =>
    lotPositions(replayLedger(transactions, { method: 'fifo', base: '', openings: from }).lots)
  const before = replayed(portfolio.transactions, openings)
  const edited = withLinkedTickers(
    new Set(
      [...before, ...portfolio.positions]
        .map((position) => position.ticker)
        .filter(
          (ticker) => Math.abs(quantityOf(before, ticker) - quantityOf(portfolio.positions, ticker)) > 1e-6,
        ),
    ),
    portfolio.transactions,
  )
  const positions = replayed(
    [
      ...portfolio.transactions.filter((transaction) => !edited.has(transaction.ticker)),
      ...added,
    ],
    [
      ...openings.filter((position) => !edited.has(position.ticker)),
      ...portfolio.positions.filter((position) => edited.has(position.ticker)),
    ],
  )
  const next = { ...portfolio, openings, positions, transactions: [...portfolio.transactions, ...added] }
  return portfolio.prices === undefined
    ? next
    : {
        ...next,
        prices: reconcileManualPrices(portfolio.prices, added),
      }
}

/** Tickers whose recorded lots disagree with the position list. */
export function unreconciledTickers(portfolio: Portfolio, lots: Lot[]): string[] {
  const recorded = lotPositions(lots)
  return [...new Set([...recorded, ...portfolio.positions].map((position) => position.ticker))].filter(
    (ticker) => Math.abs(quantityOf(recorded, ticker) - quantityOf(portfolio.positions, ticker)) > 1e-6,
  )
}
