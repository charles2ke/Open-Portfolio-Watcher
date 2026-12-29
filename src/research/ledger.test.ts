import { describe, expect, it } from 'vitest'
import {
  cashEffect,
  isIsoDate,
  lotPositions,
  openingBalances,
  recordTransactions,
  replayLedger,
  validateTransaction,
} from './ledger'
import { buildTaxReport, taxReportToCsv, taxReportToHtml, taxYears } from './taxReport'
import type { Portfolio, Transaction } from './types'

let counter = 0
function tx(overrides: Partial<Transaction>): Transaction {
  counter += 1
  return {
    id: `t${counter}`,
    date: '2024-01-02',
    ticker: 'ACME',
    type: 'buy',
    quantity: 10,
    price: 100,
    currency: 'USD',
    ...overrides,
  }
}

function account(overrides: Partial<Portfolio> = {}): Portfolio {
  return { id: 'p', name: 'Broker', cash: 0, benchmark: 'MKT', positions: [], transactions: [], ...overrides }
}

/**
 * Hand-computed fixture, base currency USD.
 *
 *   2023-01-10 buy  10 @ 100, fee 10            cost 1,010.00 (101.00 a share)
 *   2023-06-10 buy  10 EUR @ 120, fee 10, 1.10  cost (1,200 + 10) * 1.10 = 1,331.00
 *   2024-02-01 split 2 for 1                    20 shares @ 50.50 and 20 @ 66.55
 *   2024-03-01 sell 30 @ 80, fee 30             proceeds 2,370.00 (79.00 a share)
 *   2024-04-01 dividend 10 shares @ 1, 1.50 withheld
 *
 * FIFO: 20 * 79 = 1,580 - 1,010 = 570.00; 10 * 79 = 790 - 665.50 = 124.50; total 694.50.
 * Average: pool 2,341 / 40 = 58.525; 30 * 58.525 = 1,755.75; gain 614.25.
 */
const fixture = [
  tx({ id: 'b1', date: '2023-01-10', fee: 10 }),
  tx({ id: 'b2', date: '2023-06-10', price: 120, fee: 10, currency: 'EUR', fxRate: 1.1 }),
  tx({ id: 'sp', date: '2024-02-01', type: 'split', quantity: 0, price: 0, ratio: 2 }),
  tx({ id: 's1', date: '2024-03-01', type: 'sell', quantity: 30, price: 80, fee: 30 }),
  tx({ id: 'd1', date: '2024-04-01', type: 'dividend', quantity: 10, price: 1, fee: 1.5 }),
]

describe('tax report', () => {
  const portfolio = recordTransactions(account(), fixture)

  it('adjusts the position for the split', () => {
    expect(portfolio.positions).toEqual([{ ticker: 'ACME', quantity: 10 }])
    expect(portfolio.transactions).toHaveLength(5)
  })

  it('matches hand-computed FIFO gains with fees and currency conversion', () => {
    const report = buildTaxReport(portfolio, 'fifo')
    expect(report.realised.map(({ acquired, quantity, proceeds, cost, gain }) => ({ acquired, quantity, proceeds, cost, gain }))).toEqual([
      { acquired: '2023-01-10', quantity: 20, proceeds: 1580, cost: 1010, gain: 570 },
      { acquired: '2023-06-10', quantity: 10, proceeds: 790, cost: 665.5, gain: 124.5 },
    ])
    expect(report.totals).toEqual({ proceeds: 2370, cost: 1675.5, gain: 694.5, dividendsGross: 10, dividendsWithheld: 1.5 })
    expect(report.lots[0].cost).toBeCloseTo(665.5)
    expect(report.issues).toEqual([])
  })

  it('allocates per-lot rounding without changing the sale total', () => {
    const threeLots = recordTransactions(account(), [
      tx({ id: 'b1', date: '2023-01-01', quantity: 1, price: 0 }),
      tx({ id: 'b2', date: '2023-01-02', quantity: 1, price: 0 }),
      tx({ id: 'b3', date: '2023-01-03', quantity: 1, price: 0 }),
      tx({ id: 's1', date: '2024-01-01', type: 'sell', quantity: 3, price: 1 / 3 }),
    ])
    const report = buildTaxReport(threeLots, 'fifo')
    expect(report.realised.map((entry) => entry.proceeds)).toEqual([0.33, 0.34, 0.33])
    expect(report.totals.proceeds).toBe(1)
  })

  it('uses rounded cumulative proceeds for many small lots', () => {
    const buys = Array.from({ length: 10 }, (_, index) =>
      tx({ id: `b${index}`, date: `2023-01-${String(index + 1).padStart(2, '0')}`, quantity: 1, price: 0.005 }),
    )
    const portfolio = recordTransactions(account(), [
      ...buys,
      tx({ id: 's1', date: '2024-01-01', type: 'sell', quantity: 10, price: 0.005 }),
    ])
    const report = buildTaxReport(portfolio, 'fifo')
    expect(report.realised.map((entry) => entry.proceeds)).toEqual([
      0.01, 0, 0.01, 0, 0.01, 0, 0.01, 0, 0.01, 0,
    ])
    expect(report.realised.every((entry) => (entry.proceeds ?? 0) >= 0)).toBe(true)
    expect(report.totals.proceeds).toBe(0.05)
  })

  it('preserves a two-lot sale total after a fee', () => {
    const portfolio = recordTransactions(account(), [
      tx({ id: 'b1', date: '2023-01-01', quantity: 1, price: 1 }),
      tx({ id: 'b2', date: '2023-01-02', quantity: 1, price: 1 }),
      tx({ id: 's1', date: '2024-01-01', type: 'sell', quantity: 2, price: 1, fee: 0.01 }),
    ])
    const report = buildTaxReport(portfolio, 'fifo')
    expect(report.realised.map((entry) => entry.proceeds)).toEqual([1, 0.99])
    expect(report.totals.proceeds).toBe(1.99)
  })

  it('matches hand-computed average-cost gains', () => {
    const report = buildTaxReport(portfolio, 'average')
    expect(report.realised).toHaveLength(1)
    expect(report.totals).toMatchObject({ proceeds: 2370, cost: 1755.75, gain: 614.25 })
    expect(report.lots[0].cost).toBeCloseTo(585.25)
    expect(taxReportToCsv(report)).toContain('ACME,Pooled,2024-03-01,30,2370.00,1755.75,614.25')
  })

  it('filters by year and exports CSV and escaped HTML', () => {
    expect(taxYears(portfolio)).toEqual(['2024'])
    expect(buildTaxReport(portfolio, 'fifo', '2023').realised).toEqual([])
    const report = buildTaxReport({ ...portfolio, name: '<b>Mine</b>' }, 'fifo', '2024')
    expect(taxReportToCsv(report)).toContain('ACME,2023-01-10,2024-03-01,20,1580.00,1010.00,570.00')
    const html = taxReportToHtml(report)
    expect(html).toContain('&lt;b&gt;Mine&lt;/b&gt;')
    expect(html).toContain('<td>570.00</td>')
  })

  it('leaves unknown costs and rates out of the totals and says so', () => {
    const unknown = recordTransactions(account({ positions: [{ ticker: 'ACME', quantity: 5 }] }), [
      tx({ type: 'sell', quantity: 7, price: 10 }),
      tx({ ticker: 'EURO', currency: 'EUR' }),
      tx({ ticker: 'EURO', date: '2024-02-01', type: 'sell', quantity: 4, currency: 'EUR' }),
      tx({ ticker: 'EURO', date: '2024-02-02', type: 'dividend', currency: 'EUR' }),
    ])
    for (const method of ['fifo', 'average'] as const) {
      const report = buildTaxReport(unknown, method)
      expect(report.totals.gain).toBe(0)
      expect(report.incompleteDisposals).toBe(3)
      expect(report.incompleteDividends).toBe(1)
      expect(report.issues.join(' ')).toContain('2 more shares were sold')
      expect(report.issues.join(' ')).toContain('no EUR to USD exchange rate')
      expect(taxReportToCsv(report)).toContain('Not available')
    }
  })

  it('flags positions that no longer match the history', () => {
    const edited = { ...portfolio, positions: [{ ticker: 'ACME', quantity: 11 }] }
    expect(buildTaxReport(edited, 'fifo').issues[0]).toContain('does not match')
  })
})

describe('corporate actions', () => {
  const buys = [tx({ date: '2023-01-01' }), tx({ date: '2023-02-01', price: 200 })]
  const replay = (action: Partial<Transaction>, method: 'fifo' | 'average' = 'fifo') =>
    replayLedger([...buys, tx({ date: '2023-03-01', quantity: 0, price: 0, ...action })], { method, base: 'USD' })

  it('carries cost and acquisition dates through ticker changes and mergers', () => {
    expect(replay({ type: 'ticker-change', newTicker: 'NEWCO' }).lots).toEqual([
      { ticker: 'NEWCO', acquired: '2023-01-01', quantity: 10, cost: 1000 },
      { ticker: 'NEWCO', acquired: '2023-02-01', quantity: 10, cost: 2000 },
    ])
    expect(replay({ type: 'merger', newTicker: 'BIG', ratio: 0.5 }, 'average').lots).toEqual([
      { ticker: 'BIG', acquired: null, quantity: 10, cost: 3000 },
    ])
  })

  it('splits cost basis on a spin-off', () => {
    const { lots } = replay({ type: 'spin-off', newTicker: 'KID', ratio: 0.25, costShare: 0.2 })
    expect(lotPositions(lots)).toEqual([
      { ticker: 'ACME', quantity: 20 },
      { ticker: 'KID', quantity: 5 },
    ])
    expect(lots.filter((lot) => lot.ticker === 'KID').map((lot) => lot.cost)).toEqual([200, 400])
    expect(lots.filter((lot) => lot.ticker === 'ACME').map((lot) => lot.cost)).toEqual([800, 1600])
  })

  it('keeps an average-cost pool unknown once any part of it is unknown', () => {
    const foreign = tx({ date: '2023-03-01', currency: 'EUR' })
    expect(replayLedger([...buys, foreign], { method: 'average', base: 'USD' }).lots).toEqual([
      { ticker: 'ACME', acquired: null, quantity: 30, cost: null },
    ])
  })

  it('sells opening balances of unknown cost before dated lots', () => {
    const { lots, realised } = replayLedger([tx({ date: '2023-01-01' }), tx({ date: '2023-02-01', type: 'sell', quantity: 7 })], {
      method: 'fifo',
      base: 'USD',
      openings: [{ ticker: 'ACME', quantity: 5 }],
    })
    expect(realised.map((entry) => entry.gain)).toEqual([null, 0])
    expect(lots).toEqual([{ ticker: 'ACME', acquired: '2023-01-01', quantity: 8, cost: 800 }])
  })

  it('leaves later lots and cash movements alone when the first lot covers a sale', () => {
    for (const method of ['fifo', 'average'] as const) {
      const { lots } = replayLedger(
        [...buys, tx({ type: 'deposit', ticker: '' }), tx({ date: '2024-01-03', type: 'sell', quantity: 4 })],
        { method, base: 'USD', openings: [{ ticker: 'OLD', quantity: 1 }, { ticker: 'OLD', quantity: 1 }] },
      )
      expect(lotPositions(lots)).toContainEqual({ ticker: 'ACME', quantity: 16 })
    }
  })

  it('reports an action on a security that was not held', () => {
    expect(replay({ ticker: 'NONE', type: 'split', ratio: 2 }).issues[0]).toContain('no NONE shares')
  })

  it('applies same-day splits before trades', () => {
    const { lots } = replayLedger(
      [
        tx({ date: '2024-01-01' }),
        tx({ date: '2024-01-05', type: 'sell', quantity: 15 }),
        tx({ date: '2024-01-05', type: 'split', quantity: 0, price: 0, ratio: 2 }),
      ],
      { method: 'fifo', base: 'USD' },
    )
    expect(lotPositions(lots)).toEqual([{ ticker: 'ACME', quantity: 5 }])
  })
})

describe('recordTransactions', () => {
  it('reconciles a manual price only for a newly added split', () => {
    const preAction = account({
      positions: [{ ticker: 'ACME', quantity: 10 }],
      prices: { ACME: { price: 100, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' } },
    })
    const split = recordTransactions(preAction, [
      tx({ date: '2024-01-01', type: 'split', quantity: 0, price: 0, ratio: 2 }),
    ])
    expect(split.prices?.ACME.price).toBe(50)

    const postAction = account({
      positions: [{ ticker: 'ACME', quantity: 20 }],
      prices: { ACME: { price: 100, currency: 'USD', asOf: '2024-02-01', source: 'Entered by you' } },
    })
    const laterSplit = recordTransactions(postAction, [
      tx({ date: '2024-01-01', type: 'split', quantity: 0, price: 0, ratio: 2 }),
    ])
    expect(laterSplit.prices?.ACME.price).toBe(100)
  })

  it('migrates manual prices for ticker changes and mergers', () => {
    const start = account({
      positions: [{ ticker: 'OLD', quantity: 10 }, { ticker: 'TARGET', quantity: 2 }],
      prices: {
        OLD: { price: 80, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' },
        TARGET: { price: 999, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' },
      },
    })
    const renamed = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'OLD', type: 'ticker-change', quantity: 0, price: 0, newTicker: 'NEW' }),
    ])
    expect(renamed.prices?.OLD).toBeUndefined()
    expect(renamed.prices?.NEW).toMatchObject({ price: 80, asOf: '2023-12-31' })

    const merged = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'OLD', type: 'merger', quantity: 0, price: 0, ratio: 0.5, newTicker: 'TARGET' }),
    ])
    expect(merged.prices?.OLD).toBeUndefined()
    expect(merged.prices?.TARGET.price).toBe(999)
  })

  it('scales valid merger prices and conservatively removes invalid merger prices', () => {
    const start = account({
      positions: [{ ticker: 'OLD', quantity: 10 }],
      prices: { OLD: { price: 80, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' } },
    })
    const scaled = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'OLD', type: 'merger', quantity: 0, price: 0, ratio: 0.25, newTicker: 'NEW' }),
    ])
    expect(scaled.prices?.NEW).toMatchObject({ price: 320, asOf: '2023-12-31' })
    expect(scaled.prices?.OLD).toBeUndefined()

    const invalid = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'OLD', type: 'merger', quantity: 0, price: 0, ratio: 0, newTicker: 'NEW' }),
    ])
    expect(invalid.prices).toBeUndefined()
  })

  it('leaves unrelated and post-action manual prices unchanged', () => {
    const start = account({
      positions: [{ ticker: 'ACME', quantity: 10 }],
      prices: {
        ACME: { price: 100, currency: 'USD', asOf: '2024-02-01', source: 'Entered by you' },
        OTHER: { price: 50, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' },
      },
    })
    const buy = recordTransactions(start, [tx({ date: '2024-01-01', quantity: 1, price: 100 })])
    expect(buy.prices).toEqual(start.prices)

    const split = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'ACME', type: 'split', quantity: 0, price: 0, ratio: 0 }),
    ])
    expect(split.prices).toEqual(start.prices)
  })

  it('handles missing corporate-action price inputs without inventing a migration', () => {
    const start = account({
      positions: [{ ticker: 'ACME', quantity: 10 }],
      prices: { ACME: { price: 100, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' } },
    })
    const missingRatio = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'ACME', type: 'split', quantity: 0, price: 0 }),
    ])
    expect(missingRatio.prices).toEqual(start.prices)

    const missingTarget = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'ACME', type: 'merger', quantity: 0, price: 0, ratio: 1 }),
    ])
    expect(missingTarget.prices).toBeUndefined()

    const missingMergerRatio = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'ACME', type: 'merger', quantity: 0, price: 0, newTicker: 'NEW' }),
    ])
    expect(missingMergerRatio.prices).toBeUndefined()

    const missingTickerTarget = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'ACME', type: 'ticker-change', quantity: 0, price: 0 }),
    ])
    expect(missingTickerTarget.prices).toBeUndefined()

    const missingOldPrice = account({
      positions: [{ ticker: 'ACME', quantity: 10 }],
      prices: { OTHER: { price: 50, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' } },
    })
    const unrelatedAction = recordTransactions(missingOldPrice, [
      tx({ date: '2024-01-01', ticker: 'ACME', type: 'ticker-change', quantity: 0, price: 0, newTicker: 'NEW' }),
    ])
    expect(unrelatedAction.prices).toEqual(missingOldPrice.prices)
  })

  it('conservatively invalidates an old manual price for a newly added spin-off', () => {
    const start = account({
      positions: [{ ticker: 'PAR', quantity: 10 }],
      prices: { PAR: { price: 80, currency: 'USD', asOf: '2023-12-31', source: 'Entered by you' } },
    })
    const next = recordTransactions(start, [
      tx({ date: '2024-01-01', ticker: 'PAR', type: 'spin-off', quantity: 0, price: 0, ratio: 0.5, newTicker: 'SPN', costShare: 0.2 }),
    ])
    expect(next.prices?.PAR).toBeUndefined()
  })

  it('applies an earlier recorded split to trades imported later', () => {
    const first = recordTransactions(account(), [
      tx({ date: '2022-01-01' }),
      tx({ date: '2023-01-01', type: 'split', quantity: 0, price: 0, ratio: 3 }),
    ])
    const later = recordTransactions(first, [tx({ date: '2022-06-01', quantity: 5 })])
    expect(later.positions).toEqual([{ ticker: 'ACME', quantity: 45 }])
  })

  it('keeps unexplained holdings as opening balances', () => {
    const held = account({ positions: [{ ticker: 'ACME', quantity: 8 }], transactions: [tx({ quantity: 3 })] })
    expect(openingBalances(held)).toEqual([{ ticker: 'ACME', quantity: 5 }])
    expect(recordTransactions(held, [tx({ quantity: 2 })]).positions).toEqual([{ ticker: 'ACME', quantity: 10 }])
  })

  it('respects positions that were removed or edited by hand', () => {
    const removed = { ...recordTransactions(account(), [tx({}), tx({ ticker: 'KEEP' })]), positions: [{ ticker: 'KEEP', quantity: 10 }] }
    expect(recordTransactions(removed, [tx({ quantity: 1 })]).positions).toEqual([
      { ticker: 'KEEP', quantity: 10 },
      { ticker: 'ACME', quantity: 1 },
    ])
  })
})

describe('hand-edited positions with recorded history', () => {
  const deposit = () => tx({ type: 'deposit', ticker: '', quantity: 1, price: 500 })
  const without = (portfolio: Portfolio, ticker: string): Portfolio => ({
    ...portfolio,
    positions: portfolio.positions.filter((position) => position.ticker !== ticker),
  })

  it('keeps a spun-off holding when its parent is removed', () => {
    const start = account({ positions: [{ ticker: 'PAR', quantity: 100 }] })
    const spun = recordTransactions(start, [tx({ type: 'spin-off', ticker: 'PAR', newTicker: 'SPN', ratio: 0.5, costShare: 0.2 })])
    const next = recordTransactions(without(spun, 'PAR'), [deposit()])
    expect(next.positions).toEqual([{ ticker: 'SPN', quantity: 50 }])
    expect(recordTransactions(next, [deposit()]).positions).toEqual([{ ticker: 'SPN', quantity: 50 }])
  })

  it('does not bring back a renamed holding that was removed', () => {
    const start = account({ positions: [{ ticker: 'OLD', quantity: 100 }] })
    const renamed = recordTransactions(start, [tx({ type: 'ticker-change', ticker: 'OLD', newTicker: 'NEW' })])
    expect(recordTransactions(without(renamed, 'NEW'), [deposit()]).positions).toEqual([])
  })

  it('drops the unknown opening shares once the position is removed, so real history can replace them', () => {
    const start = recordTransactions(account({ positions: [{ ticker: 'ACME', quantity: 220 }] }), [deposit()])
    const removed = without(start, 'ACME')
    expect(openingBalances(removed)).toEqual([])
    const next = recordTransactions(removed, [
      tx({ quantity: 320, price: 10 }),
      tx({ type: 'sell', date: '2024-02-01', quantity: 100, price: 20 }),
    ])
    expect(next.positions).toEqual([{ ticker: 'ACME', quantity: 220 }])
    const report = buildTaxReport(next, 'fifo')
    expect(report.realised.map((entry) => entry.gain)).toEqual([1000])
  })

  it('keeps the opening shares that recorded sales came from', () => {
    const sale = tx({ type: 'sell', quantity: 100, price: 20 })
    const start = recordTransactions(account({ positions: [{ ticker: 'ACME', quantity: 220 }] }), [sale])
    expect(openingBalances(without(start, 'ACME'))).toEqual([{ ticker: 'ACME', quantity: 100 }])
    const sold = recordTransactions(account({ positions: [{ ticker: 'ACME', quantity: 100 }] }), [sale])
    expect(openingBalances(sold)).toEqual([{ ticker: 'ACME', quantity: 100 }])
  })

  it('treats shares added by hand as an opening balance, but not across a split', () => {
    const bought = recordTransactions(account(), [tx({ quantity: 10 })])
    expect(openingBalances({ ...bought, positions: [{ ticker: 'ACME', quantity: 15 }] })).toEqual([{ ticker: 'ACME', quantity: 5 }])
    const split = recordTransactions(bought, [tx({ type: 'split', ratio: 2, date: '2024-02-01' })])
    expect(openingBalances({ ...split, positions: [{ ticker: 'ACME', quantity: 25 }] })).toEqual([])
    expect(openingBalances({ ...split, positions: [] })).toEqual([])
    const opened = recordTransactions(account({ positions: [{ ticker: 'ACME', quantity: 10 }] }), [tx({ type: 'split', ratio: 2 })])
    expect(openingBalances({ ...opened, positions: [{ ticker: 'ACME', quantity: 25 }] })).toEqual([{ ticker: 'ACME', quantity: 10 }])
    expect(openingBalances({ ...opened, positions: [] })).toEqual([])
  })
})

describe('transaction rules', () => {
  it('computes signed cash effects in the base currency', () => {
    expect(cashEffect(tx({ fee: 5 }), 'USD')).toBe(-1005)
    expect(cashEffect(tx({ type: 'sell', fee: 5 }), 'USD')).toBe(995)
    expect(cashEffect(tx({ type: 'withdrawal', ticker: '' }), 'USD')).toBe(-1000)
    expect(cashEffect(tx({ type: 'split' }), 'USD')).toBe(0)
    expect(cashEffect(tx({ currency: 'EUR' }), 'USD')).toBeNull()
    expect(cashEffect(tx({ currency: undefined }), 'USD')).toBe(-1000)
  })

  it('validates dates', () => {
    expect(isIsoDate('2024-02-29')).toBe(true)
    expect(isIsoDate('2023-02-29')).toBe(false)
    expect(isIsoDate('2023-13-01')).toBe(false)
    expect(isIsoDate('01/02/2023')).toBe(false)
  })

  it.each<[Partial<Transaction>, string | null]>([
    [{}, null],
    [{ type: 'deposit', ticker: '' }, null],
    [{ date: 'x' }, 'valid date'],
    [{ ticker: '' }, 'valid ticker'],
    [{ fee: -1 }, 'fee'],
    [{ currency: 'usd' }, 'currency code'],
    [{ fxRate: 0 }, 'exchange rate'],
    [{ quantity: 0 }, 'quantity'],
    [{ price: -1 }, 'price'],
    [{ type: 'split', ratio: 2 }, null],
    [{ type: 'split' }, 'ratio'],
    [{ type: 'ticker-change', newTicker: 'NEWCO' }, null],
    [{ type: 'ticker-change' }, 'new ticker'],
    [{ type: 'merger', ratio: 1, newTicker: 'ACME' }, 'new ticker'],
    [{ type: 'spin-off', ratio: 1, newTicker: 'KID', costShare: 0.1 }, null],
    [{ type: 'spin-off', ratio: 1, newTicker: 'KID' }, 'cost basis'],
  ])('validates %o', (overrides, problem) => {
    const result = validateTransaction(tx(overrides))
    if (problem === null) expect(result).toBeNull()
    else expect(result).toContain(problem)
  })
})
