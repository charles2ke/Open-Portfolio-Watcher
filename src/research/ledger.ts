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
 * Deterministic tie-break: corporate actions, purchases, then disposals.
 * Same-day purchase/disposal pairs are marked ambiguous during replay.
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
  options: {
    method: LotMethod
    base: string
    openings?: Position[]
    openingDisposals?: { ticker: string; date: string; quantity: number }[]
    actionAffectedTickers?: Set<string>
    /** Filled with the quantity sold beyond the holdings, per security. */
    shortfalls?: Map<string, number>
  },
): LedgerResult {
  const { method, base, openings = [], openingDisposals, actionAffectedTickers, shortfalls } = options
  let lots: Lot[] = []
  const realised: RealisedGain[] = []
  const dividends: DividendReceipt[] = []
  const issues: string[] = []
  const sameDayTrades = new Set<string>()
  const tradeTypesByDay = new Map<string, Set<TransactionType>>()
  for (const transaction of transactions) {
    if (transaction.type !== 'buy' && transaction.type !== 'sell') continue
    const key = `${transaction.date}\u0000${transaction.ticker}`
    const types = tradeTypesByDay.get(key) ?? new Set<TransactionType>()
    types.add(transaction.type)
    tradeTypesByDay.set(key, types)
  }
  for (const [key, types] of tradeTypesByDay) {
    if (types.has('buy') && types.has('sell')) sameDayTrades.add(key)
  }
  const ambiguousFifoLots = new WeakSet<Lot>()
  const actionAffectedLots = new WeakSet<Lot>()
  const fifoCohorts = new Map<string, Lot>()
  const allocatedCosts = new Map<string, { raw: number; rounded: number }>()
  const openingQuantities = new WeakMap<Lot, number>()
  const reportedAmbiguities = new Set<string>()
  const reportedCohorts = new Set<string>()
  const cohortKey = (lot: Lot) => `${lot.acquired}\u0000${lot.ticker}`

  /** FIFO keeps acquisition order; average cost keeps one pool per security. */
  const addLot = (lot: Lot, openingQuantity = 0, ambiguousFifoCohort = false, actionAffected = false) => {
    const key = method === 'fifo' && lot.acquired !== null ? cohortKey(lot) : undefined
    const pool = method === 'average'
      ? lots.find((entry) => entry.ticker === lot.ticker)
      : key === undefined ? undefined : fifoCohorts.get(key)
    if (pool) {
      if (key !== undefined) {
        const unitCost = (entry: Lot) => entry.cost === null ? null : entry.cost / entry.quantity
        const poolUnitCost = unitCost(pool)
        const lotUnitCost = unitCost(lot)
        const differentCost = poolUnitCost === null || lotUnitCost === null
          ? poolUnitCost !== lotUnitCost
          : Math.abs(poolUnitCost - lotUnitCost) >
            Number.EPSILON * 8 * Math.max(Math.abs(poolUnitCost), Math.abs(lotUnitCost))
        const ambiguous = ambiguousFifoCohort || ambiguousFifoLots.has(pool) || differentCost
        if (ambiguous) {
          ambiguousFifoLots.add(pool)
          if (!reportedCohorts.has(key)) {
            issues.push(
              `${lot.ticker} has same-day purchases with different per-share costs on ${lot.acquired}; individual FIFO order is unknown, so a partial disposal has unavailable basis while a full-cohort disposal retains aggregate basis.`,
            )
            reportedCohorts.add(key)
          }
        }
      }
      pool.cost = pool.cost === null || lot.cost === null ? null : pool.cost + lot.cost
      pool.quantity += lot.quantity
      openingQuantities.set(pool, openingQuantities.get(pool)! + openingQuantity)
      if (actionAffected) actionAffectedLots.add(pool)
      return
    }
    const next = method === 'average' ? { ...lot, acquired: null } : lot
    if (key !== undefined) fifoCohorts.set(key, next)
    if (ambiguousFifoCohort) ambiguousFifoLots.add(next)
    if (actionAffected) actionAffectedLots.add(next)
    const last = lots[lots.length - 1]
    if (last === undefined || (last.acquired ?? '') <= (next.acquired ?? '')) {
      lots.push(next)
      openingQuantities.set(next, openingQuantity)
      return
    }
    const index = lots.findIndex((entry) => (entry.acquired ?? '') > (next.acquired ?? ''))
    lots.splice(index, 0, next)
    openingQuantities.set(next, openingQuantity)
  }

  const sell = (transaction: Transaction, rate: number | null) => {
    const { id, ticker, date, quantity } = transaction
    const net = quantity * transaction.price - (transaction.fee ?? 0)
    const totalProceeds = rate === null ? null : roundTo(net * rate)
    let allocatedProceeds = 0
    let allocatedQuantity = 0
    const ambiguous = sameDayTrades.has(`${date}\u0000${ticker}`)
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
      let roundedCost: number | null = null
      if (cost !== null && !ambiguous) {
        const allocation = allocatedCosts.get(ticker) ?? { raw: 0, rounded: 0 }
        const nextRaw = allocation.raw + cost
        const nextRounded = roundTo(nextRaw)
        roundedCost = roundTo(nextRounded - allocation.rounded)
        allocatedCosts.set(ticker, { raw: nextRaw, rounded: nextRounded })
      }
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
      const consumesLot = lot.quantity - sold <= EPSILON
      if (ambiguousFifoLots.has(lot) && !consumesLot) lot.cost = null
      const cost = lot.cost === null ? null : consumesLot ? lot.cost : lot.cost * (sold / lot.quantity)
      const trackedOpening = openingQuantities.get(lot)!
      const soldOpening = consumesLot ? trackedOpening : trackedOpening * (sold / lot.quantity)
      if (soldOpening > EPSILON) openingDisposals?.push({ ticker, date, quantity: soldOpening })
      openingQuantities.set(lot, Math.max(0, trackedOpening - soldOpening))
      dispose(lot.acquired, sold, cost, remaining - sold <= EPSILON)
      lot.cost = scaled(lot.cost, 1 - sold / lot.quantity)
      lot.quantity -= sold
      remaining -= sold
      if (consumesLot && method === 'fifo' && lot.acquired !== null) {
        fifoCohorts.delete(cohortKey(lot))
      }
    }
    if (remaining > EPSILON) {
      shortfalls?.set(ticker, (shortfalls.get(ticker) ?? 0) + remaining)
      dispose(null, remaining, null, true)
      issues.push(
        `${ticker} sale on ${date}: ${roundTo(remaining, 6)} more shares were sold than the history shows as bought, so their cost basis is not available.`,
      )
    }
    if (ambiguous) {
      for (const lot of lots) {
        if (lot.ticker === ticker) lot.cost = null
      }
      const key = `${date}\u0000${ticker}`
      if (!reportedAmbiguities.has(key)) {
        issues.push(
          `${ticker} has both purchases and sales on ${date}; their intraday order is unknown, so affected cost basis is not available.`,
        )
        reportedAmbiguities.add(key)
      }
    }
    lots = lots.filter((lot) => lot.quantity > EPSILON)
  }

  const reorganise = (transaction: Transaction) => {
    const { ticker, type, newTicker = ticker, costShare = 0 } = transaction
    const ratio = type === 'ticker-change' ? 1 : transaction.ratio ?? 1
    const affected = lots.filter((lot) => lot.ticker === ticker)
    if (affected.length === 0) {
      issues.push(`${TRANSACTION_LABELS[type]} on ${transaction.date}: no ${ticker} shares were held, so nothing changed.`)
      return
    }
    if (type === 'split') {
      for (const lot of affected) {
        lot.quantity *= ratio
        openingQuantities.set(lot, openingQuantities.get(lot)! * ratio)
        actionAffectedLots.add(lot)
      }
      return
    }
    if (type === 'spin-off') {
      for (const lot of affected) {
        const openingQuantity = openingQuantities.get(lot)!
        addLot(
          { ...lot, ticker: newTicker, quantity: lot.quantity * ratio, cost: scaled(lot.cost, costShare) },
          openingQuantity * ratio,
          ambiguousFifoLots.has(lot),
          true,
        )
        lot.cost = scaled(lot.cost, 1 - costShare)
        actionAffectedLots.add(lot)
      }
      return
    }
    lots = lots.filter((lot) => lot.ticker !== ticker)
    for (const lot of affected) {
      if (method === 'fifo' && lot.acquired !== null) fifoCohorts.delete(cohortKey(lot))
      addLot(
        { ...lot, ticker: newTicker, quantity: lot.quantity * ratio },
        openingQuantities.get(lot)! * ratio,
        ambiguousFifoLots.has(lot),
        true,
      )
    }
  }

  for (const opening of openings) {
    addLot({ ticker: opening.ticker, acquired: null, quantity: opening.quantity, cost: null }, opening.quantity)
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
  if (actionAffectedTickers) {
    actionAffectedTickers.clear()
    for (const lot of lots) {
      if (actionAffectedLots.has(lot)) actionAffectedTickers.add(lot.ticker)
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
  const orderedSplits = sortTransactions(transactions).filter(({ type }) => type === 'split')
  const split = new Set(orderedSplits.map(({ ticker }) => ticker))
  return [...new Set([...openings, ...positions].map((position) => position.ticker))]
    .map((ticker) => {
      const opening = quantityOf(openings, ticker)
      const held = quantityOf(positions, ticker)
      const change = held - quantityOf(recorded, ticker)
      if (Math.abs(change) <= 1e-6 || linked.has(ticker)) return { ticker, quantity: opening }
      if (split.has(ticker) && (held !== 0 || opening <= EPSILON)) {
        return { ticker, quantity: opening }
      }
      if (opening > EPSILON) {
        const openingDisposals: { ticker: string; date: string; quantity: number }[] = []
        replayLedger(transactions, {
          method: 'fifo',
          base: '',
          openings: [{ ticker, quantity: opening }],
          openingDisposals,
        })
        let consumed = 0
        for (const disposal of openingDisposals) {
          const ratio = orderedSplits
            .filter((transaction) => transaction.ticker === ticker && transaction.date <= disposal.date)
            .reduce((product, transaction) => product * (transaction.ratio ?? 1), 1)
          consumed += disposal.quantity / ratio
        }
        return {
          ticker,
          quantity: roundTo(held === 0 ? Math.min(opening, consumed) : Math.max(opening + change, consumed), 8),
        }
      }
      return { ticker, quantity: roundTo(opening + change, 8) }
    })
    .filter((position) => position.quantity > EPSILON)
}

/** Securities whose currently surviving lots were affected by a recorded action. */
export function actionAffectedTickers(portfolio: Portfolio): Set<string> {
  const affected = new Set<string>()
  replayLedger(portfolio.transactions, {
    method: 'fifo',
    base: baseCurrency(portfolio),
    openings: openingBalances(portfolio),
    actionAffectedTickers: affected,
  })
  return affected
}

/** Adds every ticker a corporate action connects to the given ones. */
export function withLinkedTickers(tickers: Set<string>, transactions: Transaction[]): Set<string> {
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
  history: Transaction[],
): Portfolio['prices'] {
  const next = { ...prices }
  for (const action of sortTransactions(actions)) {
    if (!isCorporateAction(action.type)) continue
    const oldPrice = next[action.ticker]
    if (action.type === 'split') {
      // A quote with no observation date may already reflect the split, so it cannot be adjusted.
      if (oldPrice?.asOf === '') delete next[action.ticker]
      else if (oldPrice !== undefined && oldPrice.asOf < action.date && action.ratio !== undefined && positive(action.ratio)) {
        next[action.ticker] = { ...oldPrice, price: oldPrice.price / action.ratio }
      }
    } else if (action.type === 'ticker-change') {
      if (oldPrice !== undefined && oldPrice.asOf < action.date) {
        delete next[action.ticker]
        if (action.newTicker !== undefined && next[action.newTicker] === undefined) {
          next[action.newTicker] = oldPrice
        }
      }
    } else if (action.type === 'merger' && oldPrice !== undefined && oldPrice.asOf < action.date) {
      delete next[action.ticker]
    } else if (oldPrice !== undefined && oldPrice.asOf < action.date) {
      delete next[action.ticker]
    }
  }
  const transitions = sortTransactions([...history, ...actions]).filter(
    (transaction) => isCorporateAction(transaction.type) && transaction.newTicker !== undefined,
  )
  const groups: { date: string; bySource: Map<string, string[]> }[] = []
  for (const transition of transitions) {
    let group = groups[groups.length - 1]
    if (group === undefined || group.date !== transition.date) {
      group = { date: transition.date, bySource: new Map() }
      groups.push(group)
    }
    const targets = group.bySource.get(transition.ticker) ?? []
    targets.push(transition.newTicker!)
    group.bySource.set(transition.ticker, targets)
  }
  for (const action of actions) {
    if (!isCorporateAction(action.type)) continue
    const roots = new Set([action.newTicker ?? action.ticker])
    if (action.type === 'spin-off') roots.add(action.ticker)
    const reachable = new Set(roots)
    const successors = new Set<string>()
    for (const { date, bySource } of groups) {
      if (date < action.date) continue
      const queue = [...bySource.keys()].filter((ticker) => reachable.has(ticker))
      const scheduled = new Set(queue)
      for (let cursor = 0; cursor < queue.length; cursor += 1) {
        const ticker = queue[cursor]
        for (const target of bySource.get(ticker)!) {
          if (!roots.has(target)) successors.add(target)
          reachable.add(target)
          if (bySource.has(target) && !scheduled.has(target)) {
            scheduled.add(target)
            queue.push(target)
          }
        }
      }
    }
    for (const ticker of successors) {
      const successorPrice = next[ticker]
      if (successorPrice !== undefined && successorPrice.asOf < action.date) delete next[ticker]
    }
  }
  return Object.keys(next).length === 0 ? undefined : next
}

/**
 * What newly added transactions are replayed against. A position that was edited
 * or removed by hand is taken as it stands, together with any security a
 * corporate action links it to, so its recorded transactions are left out.
 */
export function replayBasis(portfolio: Portfolio): {
  openings: Position[]
  history: Transaction[]
  from: Position[]
} {
  const openings = openingBalances(portfolio)
  const before = lotPositions(
    replayLedger(portfolio.transactions, { method: 'fifo', base: '', openings }).lots,
  )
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
  return {
    openings,
    history: portfolio.transactions.filter((transaction) => !edited.has(transaction.ticker)),
    from: [
      ...openings.filter((position) => !edited.has(position.ticker)),
      ...portfolio.positions.filter((position) => edited.has(position.ticker)),
    ],
  }
}

/**
 * Adds transactions and recalculates positions by replaying the whole history,
 * so an import that predates a recorded split is still adjusted by it. Holdings
 * edited by hand only have the new transactions applied to them.
 */
export function recordTransactions(portfolio: Portfolio, added: Transaction[]): Portfolio {
  const { openings, history, from } = replayBasis(portfolio)
  const positions = lotPositions(
    replayLedger([...history, ...added], { method: 'fifo', base: '', openings: from }).lots,
  )
  const next = { ...portfolio, openings, positions, transactions: [...portfolio.transactions, ...added] }
  return portfolio.prices === undefined
    ? next
    : {
        ...next,
        prices: reconcileManualPrices(portfolio.prices, added, portfolio.transactions),
      }
}

/** Tickers whose recorded lots disagree with the position list. */
export function unreconciledTickers(portfolio: Portfolio, lots: Lot[]): string[] {
  const recorded = lotPositions(lots)
  return [...new Set([...recorded, ...portfolio.positions].map((position) => position.ticker))].filter(
    (ticker) => Math.abs(quantityOf(recorded, ticker) - quantityOf(portfolio.positions, ticker)) > 1e-6,
  )
}
