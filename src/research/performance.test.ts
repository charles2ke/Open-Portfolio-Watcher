import { describe, expect, it } from 'vitest'
import { recordTransactions } from './ledger'
import { closeOn, measurePerformance, valuationDate, xirr } from './performance'
import { computeNetWorth, convert, DEFAULT_NET_WORTH } from './netWorth'
import { AS_OF, getCompany } from './universe'
import type { NetWorthSettings } from './netWorth'
import type { Portfolio, Transaction } from './types'

const account = (overrides: Partial<Portfolio> = {}): Portfolio => ({
  id: 'a', name: 'Broker', cash: 100, benchmark: 'x', positions: [], transactions: [], ...overrides,
})
let counter = 0
const tx = (overrides: Partial<Transaction>): Transaction => {
  counter += 1
  return { id: `t${counter}`, date: '2025-01-01', ticker: 'ACME', type: 'buy', quantity: 10, price: 100, currency: 'USD', ...overrides }
}
const priced = (price: number) => ({ ACME: { price, currency: 'USD', asOf: '2026-01-01', source: 'You' } })
const measure = (portfolio: Portfolio, end = '2026-01-01', settings = DEFAULT_NET_WORTH) =>
  measurePerformance(portfolio, settings, end)

describe('xirr', () => {
  it('matches known annual rates', () => {
    expect(xirr([{ date: '2025-01-01', amount: -100 }, { date: '2026-01-01', amount: 110 }])).toBeCloseTo(0.1, 6)
    expect(xirr([{ date: '2025-01-01', amount: -100 }, { date: '2026-01-01', amount: 50 }])).toBeCloseTo(-0.5, 6)
    expect(xirr([{ date: '2026-01-01', amount: 121 }, { date: '2024-01-02', amount: -100 }])).toBeCloseTo(0.1, 3)
  })

  it('has no answer when multiple roots are possible', () => {
    expect(xirr([
      { date: '2021-01-01', amount: -100 },
      { date: '2022-01-01', amount: 500 },
      { date: '2023-01-01', amount: -500 },
      { date: '2024-01-01', amount: 100 },
    ])).toBeNull()
    expect(xirr([
      { date: '2025-01-01', amount: -100 },
      { date: '2026-01-01', amount: 230 },
      { date: '2027-01-01', amount: -132 },
    ])).toBeNull()
    expect(xirr([
      { date: '2025-01-01', amount: -100 },
      { date: '2026-01-01', amount: 360 },
      { date: '2027-01-01', amount: -431 },
      { date: '2028-01-01', amount: 171.6 },
    ])).toBeNull()
  })

  it('nets same-day flows before determining whether the rate is unique', () => {
    expect(xirr([
      { date: '2026-01-01', amount: 230 },
      { date: '2025-01-01', amount: -100 },
      { date: '2025-06-01', amount: 50 },
      { date: '2025-06-01', amount: -50 },
      { date: '2026-01-01', amount: -120 },
    ])).toBeCloseTo(0.1, 6)
  })

  it('has no answer without money both ways or within range', () => {
    expect(xirr([{ date: 'invalid', amount: -1 }, { date: '2026-01-01', amount: 2 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -Infinity }, { date: '2026-01-01', amount: 2 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -1 }, { date: '2026-01-01', amount: 2000 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: 1 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -1 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -1 }, { date: '2025-01-01', amount: 5 }])).toBeNull()
    expect(xirr([{ date: '2025-01-01', amount: -1 }, { date: '2025-01-01', amount: 1 }])).toBeNull()
    expect(xirr([
      { date: '2025-01-01', amount: -100 },
      { date: '2025-01-01', amount: 100 },
      { date: '2025-01-02', amount: 0 },
    ])).toBeNull()
    expect(xirr([
      { date: '2025-01-01', amount: 420 },
      { date: '2025-06-01', amount: -224 },
      { date: '2026-01-01', amount: 211 },
      { date: '2027-01-01', amount: 319 },
    ])).toBeNull()
  })
})

describe('valuationDate', () => {
  const sample = account({ positions: [{ ticker: 'ARCL', quantity: 1 }, { ticker: 'ACME', quantity: 0 }] })

  it('measures a sample-only account up to the last sample close', () => {
    expect(valuationDate(sample, '2027-01-01')).toBe(AS_OF)
    expect(valuationDate({ ...sample, transactions: [tx({ date: '2027-01-01', type: 'deposit' })] }, '2027-01-01')).toBe(AS_OF)
  })

  it.each<[string, Portfolio]>([
    ['nothing is held', account()],
    ['a real security is held', account({ positions: [{ ticker: 'ACME', quantity: 1 }] })],
    ['a price was entered by hand', { ...sample, prices: { ARCL: { price: 1, currency: 'USD', asOf: '2027-01-01', source: 'You' } } }],
    ['there is later activity', { ...sample, transactions: [tx({ ticker: 'ARCL', date: '2027-01-01' })] }],
  ])('keeps today when %s', (_name, portfolio) => {
    expect(valuationDate(portfolio, '2027-01-01')).toBe('2027-01-01')
  })

  it('names a price with no observation date', () => {
    const portfolio = {
      ...recordTransactions(account(), [tx({})]),
      prices: { ACME: { price: 110, currency: 'USD', asOf: '', source: 'Live quote' } },
    }
    const result = measure(portfolio)
    expect(result.moneyWeighted).toBeNull()
    expect(result.reasons.join(' ')).toContain('ACME undated (as of unknown)')
    expect(computeNetWorth([portfolio], DEFAULT_NET_WORTH).lines[0].source).toBe('Live quote, date unknown')
  })
})

describe('measurePerformance', () => {
  it('explains why an indeterminate money-weighted return is withheld', () => {
    const portfolio = {
      ...recordTransactions(account(), [
        tx({ date: '2025-01-01', quantity: 1, price: 100 }),
        tx({ date: '2026-01-01', type: 'sell', quantity: 1, price: 230 }),
        tx({ date: '2027-01-01', quantity: 1, price: 132 }),
      ]),
      prices: { ACME: { price: 200, currency: 'USD', asOf: '2028-01-01', source: 'You' } },
    }
    const result = measure(portfolio, '2028-01-01')
    expect(result.moneyWeighted).toBeNull()
    expect(result.reasons.join(' ')).toContain('a unique IRR cannot be established')
  })

  it('measures a real holding without inventing a daily price history', () => {
    const portfolio = { ...recordTransactions(account(), [tx({}), tx({ type: 'dividend', date: '2025-07-02', quantity: 1, price: 20 })]), prices: priced(110) }
    const result = measure(portfolio)
    expect(result).toMatchObject({ startValue: 0, endValue: 1100, invested: 1000, withdrawn: 20, gain: 120, timeWeighted: null })
    // Average capital: 1000 - 20 * 183 / 365 = 989.97; 120 / 989.97 = 12.12%.
    expect(result.modifiedDietz).toBe(12.12)
    expect(result.moneyWeighted).toBeGreaterThan(12)
    expect(result.reasons.join(' ')).toContain('daily prices')
  })

  it('withholds every return when a manual endpoint price is stale', () => {
    const portfolio = { ...recordTransactions(account(), [tx({})]), prices: priced(110) }
    const result = measure(portfolio, '2026-06-01')
    expect(result).toMatchObject({
      endValue: 1100,
      gain: null,
      timeWeighted: null,
      moneyWeighted: null,
      modifiedDietz: null,
    })
    expect(result.reasons.join(' ')).toContain('ACME stale (as of 2026-01-01)')
  })

  it('withholds returns for stale sample prices as well as manual prices', () => {
    const date = '2025-06-02'
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date, quantity: 1, price: closeOn('ARCL', date)! }),
    ])
    const result = measure(portfolio, '2026-09-19')
    expect(result).toMatchObject({
      gain: null,
      timeWeighted: null,
      moneyWeighted: null,
      modifiedDietz: null,
    })
    expect(result.reasons.join(' ')).toContain(`ARCL stale (as of ${AS_OF})`)
  })

  it('rejects future-dated endpoint prices without using them as the end value', () => {
    const portfolio = {
      ...recordTransactions(account(), [tx({})]),
      prices: { ACME: { ...priced(110).ACME, asOf: '2026-01-02' } },
    }
    const result = measure(portfolio, '2026-01-01')
    expect(result).toMatchObject({
      endValue: null,
      gain: null,
      timeWeighted: null,
      moneyWeighted: null,
      modifiedDietz: null,
    })
    expect(result.reasons.join(' ')).toContain('ACME future-dated (as of 2026-01-02)')
  })

  it('preserves return behavior when there are no active holdings', () => {
    const dates = ['2025-06-02', '2025-09-01']
    const portfolio = {
      ...recordTransactions(account(), [
        tx({ ticker: 'ARCL', date: dates[0], price: closeOn('ARCL', dates[0])!, quantity: 1 }),
        tx({ ticker: 'ARCL', date: dates[1], type: 'sell', price: closeOn('ARCL', dates[1])!, quantity: 1 }),
      ]),
      prices: { INACTIVE: { price: 1, currency: 'USD', asOf: '2027-01-01', source: 'You' } },
    }
    const result = measure(portfolio, dates[1])
    expect(result.timeWeighted).not.toBeNull()
    expect(result.gain).not.toBeNull()
    expect(result.reasons.join(' ')).not.toContain('endpoint prices do not match')
  })

  it('ignores stale endpoint prices for zero-quantity positions', () => {
    const dates = ['2025-06-02', '2025-09-01']
    const portfolio = {
      ...recordTransactions(account(), [
        tx({ ticker: 'ARCL', date: dates[0], price: closeOn('ARCL', dates[0])!, quantity: 1 }),
        tx({ ticker: 'ARCL', date: dates[1], type: 'sell', price: closeOn('ARCL', dates[1])!, quantity: 1 }),
      ]),
      positions: [{ ticker: 'ARCL', quantity: 0 }],
      prices: { ARCL: { price: 1, currency: 'USD', asOf: '2025-08-31', source: 'You' } },
    }
    const result = measure(portfolio, dates[1])
    expect(result.gain).not.toBeNull()
    expect(result.modifiedDietz).not.toBeNull()
    expect(result.timeWeighted).toBeNull()
    expect(result.reasons.join(' ')).not.toContain('endpoint prices do not match')
  })

  it('chains time-weighted returns so a badly timed purchase does not distort them', () => {
    const [first, second] = ['2025-06-02', '2026-03-02']
    const p0 = closeOn('ARCL', first)!
    const p1 = closeOn('ARCL', second)!
    const last = closeOn('ARCL', AS_OF)!
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: first, price: p0, quantity: 1 }),
      tx({ ticker: 'ARCL', date: second, price: p1, quantity: 100 }),
    ])
    expect(measure(portfolio, AS_OF).timeWeighted).toBeCloseTo((last / p0 - 1) * 100, 1)
  })

  it('handles full exits and re-entries', () => {
    const at = (date: string) => closeOn('ARCL', date)!
    const dates = ['2025-06-02', '2025-09-01', '2026-03-02']
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: dates[0], price: at(dates[0]) }),
      tx({ ticker: 'ARCL', date: dates[1], price: at(dates[1]), type: 'sell' }),
      tx({ ticker: 'ARCL', date: dates[2], price: at(dates[2]) }),
    ])
    const expected = (at(dates[1]) / at(dates[0])) * (at(AS_OF) / at(dates[2])) - 1
    expect(measure(portfolio, AS_OF).timeWeighted).toBeCloseTo(expected * 100, 1)
    const sold = recordTransactions(account(), portfolio.transactions.slice(0, 2))
    expect(measure(sold, dates[1]).timeWeighted).toBeCloseTo((at(dates[1]) / at(dates[0]) - 1) * 100, 1)
  })

  it('withholds time-weighted return for dividends received after full liquidation, even on re-entry', () => {
    const dates = ['2025-06-02', '2025-09-01', '2025-10-01']
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: dates[0], price: closeOn('ARCL', dates[0])! }),
      tx({ ticker: 'ARCL', date: dates[1], type: 'sell', price: closeOn('ARCL', dates[1])! }),
      tx({ ticker: 'ARCL', date: dates[2], type: 'dividend', quantity: 1, price: 50 }),
    ])
    const reentered = recordTransactions(portfolio, [
      tx({ ticker: 'ARCL', date: dates[2], price: closeOn('ARCL', dates[2])! }),
    ])
    for (const result of [measure(portfolio, AS_OF), measure(reentered, AS_OF)]) {
      expect(result.timeWeighted).toBeNull()
      expect(result.reasons.join(' ')).toContain('without a preceding invested value')
    }
  })

  it('withholds time-weighted return for a dividend on the first investment day', () => {
    const date = '2025-06-02'
    const dividend = tx({ ticker: 'ARCL', date, type: 'dividend', quantity: 1, price: 50 })
    const buy = tx({ ticker: 'ARCL', date, price: closeOn('ARCL', date)! })
    for (const entries of [[dividend], [buy, dividend]]) {
      const result = measure(recordTransactions(account(), entries), AS_OF)
      expect(result.timeWeighted).toBeNull()
      expect(result.reasons.join(' ')).toContain('without a preceding invested value')
    }
  })

  it('continues to calculate time-weighted return for dividends during a holding period', () => {
    const [buyDate, dividendDate] = ['2025-06-02', '2025-09-01']
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: buyDate, quantity: 1, price: closeOn('ARCL', buyDate)! }),
      tx({ ticker: 'ARCL', date: dividendDate, type: 'dividend', quantity: 1, price: 1 }),
    ])
    const expected = ((closeOn('ARCL', dividendDate)! + 1) / closeOn('ARCL', buyDate)!)
      * (closeOn('ARCL', AS_OF)! / closeOn('ARCL', dividendDate)!) - 1
    expect(measure(portfolio, AS_OF).timeWeighted).toBeCloseTo(expected * 100, 1)
  })

  it('starts tracking price changes after a zero-cost acquisition', () => {
    const date = '2025-06-02'
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date, quantity: 1, price: 0 }),
    ])
    const result = measure(portfolio, AS_OF)
    expect(result.timeWeighted).toBeCloseTo((closeOn('ARCL', AS_OF)! / closeOn('ARCL', date)! - 1) * 100, 1)
  })

  it('values opening holdings at the first known close', () => {
    const result = measure(account({ positions: [{ ticker: 'ARCL', quantity: 2 }] }), AS_OF)
    const prices = getCompany('ARCL')!.prices
    expect(result.start).toBe(prices[0].date)
    expect(result.startValue).toBeCloseTo(prices[0].close * 2, 1)
    expect(result.timeWeighted).toBeCloseTo((prices[prices.length - 1].close / prices[0].close - 1) * 100, 1)
  })

  it.each<[string, Portfolio, string]>([
    ['nothing recorded', account(), 'No transactions'],
    ['no price', recordTransactions(account(), [tx({})]), 'no current price'],
    ['no rate', { ...recordTransactions(account(), [tx({ currency: 'EUR' })]), prices: priced(1) }, 'no exchange rate'],
    ['unknown opening', { ...recordTransactions(account({ positions: [{ ticker: 'ACME', quantity: 1 }] }), [tx({})]), prices: priced(1) }, 'starting value is not known'],
    ['edited position', { ...recordTransactions(account(), [tx({})]), positions: [{ ticker: 'ACME', quantity: 3 }], prices: priced(1) }, 'do not match'],
    ['foreign rate missing', account({ positions: [{ ticker: 'VLGR', quantity: 1 }] }), 'no current price'],
  ])('explains missing results: %s', (_name, portfolio, reason) => {
    const result = measure(portfolio)
    expect(result.gain).toBeNull()
    expect(result.reasons.join(' ')).toContain(reason)
  })

  it('withholds time-weighted return after splits and before the sample history', () => {
    const split = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: '2025-06-02' }),
      tx({ ticker: 'ARCL', date: '2025-07-01', type: 'split', ratio: 2 }),
    ])
    expect(measure(split, AS_OF).reasons.join(' ')).toContain('corporate action')
    const old = recordTransactions(account(), [tx({ ticker: 'ARCL', date: '2020-01-01' }), tx({ ticker: '', date: '2020-01-02', type: 'deposit' })])
    expect(measure(old, AS_OF).reasons.join(' ')).toContain('before the sample price history')
  })

  it.each([2, 0.5])('withholds sample endpoint valuation and returns after a %s split', (ratio) => {
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: '2025-06-02', quantity: 10, price: closeOn('ARCL', '2025-06-02')! }),
      tx({ ticker: 'ARCL', date: '2025-07-01', type: 'split', ratio }),
    ])
    const result = measure(portfolio, AS_OF)
    expect(result).toMatchObject({
      endValue: null, gain: null, timeWeighted: null, moneyWeighted: null, modifiedDietz: null,
    })
    expect(result.reasons.join(' ')).toContain('sample endpoint prices do not reflect recorded corporate actions for ARCL')
  })

  it.each(['2025-06-01', '2025-06-02'])(
    'does not reject sample prices when a split on %s precedes the first purchase',
    (splitDate) => {
      const buyDate = '2025-06-02'
      const portfolio = recordTransactions(account(), [
        tx({ ticker: 'ARCL', date: buyDate, quantity: 10, price: closeOn('ARCL', buyDate)! }),
        tx({ ticker: 'ARCL', date: splitDate, type: 'split', ratio: 2 }),
      ])
      const result = measure(portfolio, AS_OF)
      expect(portfolio.positions).toEqual([{ ticker: 'ARCL', quantity: 10 }])
      expect(result.endValue).not.toBeNull()
      expect(result.gain).not.toBeNull()
      expect(result.moneyWeighted).not.toBeNull()
      expect(result.modifiedDietz).not.toBeNull()
      expect(result.reasons.join(' ')).not.toContain('sample endpoint prices do not reflect')
    },
  )

  it('uses an action-consistent manual endpoint but still withholds daily returns', () => {
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: '2025-06-02', quantity: 10, price: 100 }),
      tx({ ticker: 'ARCL', date: '2025-07-01', type: 'split', ratio: 2 }),
    ])
    const manual = { ARCL: { price: 50, currency: 'USD', asOf: AS_OF, source: 'You' } }
    const result = measure({ ...portfolio, prices: manual }, AS_OF)
    expect(result).toMatchObject({ endValue: 1000, gain: 0, modifiedDietz: 0, timeWeighted: null })
    expect(result.moneyWeighted).toBeCloseTo(0)
    const stale = measure({ ...portfolio, prices: { ARCL: { ...manual.ARCL, asOf: '2025-06-30' } } }, AS_OF)
    expect(stale).toMatchObject({ gain: null, moneyWeighted: null, modifiedDietz: null, timeWeighted: null })
    expect(stale.reasons.join(' ')).toContain('stale')
  })

  it.each(['ticker-change', 'merger', 'spin-off'] as const)(
    'withholds affected sample prices for linked %s holdings',
    (type) => {
      const portfolio = recordTransactions(account(), [
        tx({ ticker: 'ARCL', date: '2025-06-02', quantity: 10, price: 100 }),
        tx({ ticker: 'ARCL', date: '2025-07-01', type, newTicker: 'NBLA', ratio: 1, costShare: 0.5 }),
      ])
      const result = measure(portfolio, AS_OF)
      expect(result).toMatchObject({ endValue: null, gain: null, moneyWeighted: null, modifiedDietz: null })
      expect(result.reasons.join(' ')).toContain('NBLA')
      if (type === 'spin-off') expect(result.reasons.join(' ')).toContain('ARCL')
    },
  )

  it('does not reject unaffected or fully liquidated sample holdings', () => {
    const portfolio = recordTransactions(account(), [
      tx({ ticker: 'ARCL', date: '2025-06-02', quantity: 10, price: 100 }),
      tx({ ticker: 'ARCL', date: '2025-07-01', type: 'split', ratio: 2 }),
      tx({ ticker: 'ARCL', date: '2025-08-01', type: 'sell', quantity: 20, price: 50 }),
      tx({ ticker: 'NBLA', date: '2025-09-01', quantity: 1, price: 100 }),
    ])
    const result = measure(portfolio, AS_OF)
    expect(result.endValue).not.toBeNull()
    expect(result.gain).not.toBeNull()
    expect(result.reasons.join(' ')).not.toContain('sample endpoint prices do not reflect')
  })

  it('clears the action price restriction after full liquidation and repurchase of the same ticker', () => {
    const entries = [
      tx({ ticker: 'ARCL', date: '2025-06-02', quantity: 10, price: 100 }),
      tx({ ticker: 'ARCL', date: '2025-07-01', type: 'split', ratio: 2 }),
      tx({ ticker: 'ARCL', date: '2025-08-01', type: 'sell', quantity: 20, price: 50 }),
      tx({ ticker: 'ARCL', date: '2025-09-01', quantity: 1, price: closeOn('ARCL', '2025-09-01')! }),
    ]
    const result = measure(recordTransactions(account(), entries), AS_OF)
    expect(result.endValue).not.toBeNull()
    expect(result.gain).not.toBeNull()
    expect(result.reasons.join(' ')).not.toContain('sample endpoint prices do not reflect')

    const partialSale = entries.map((entry) => entry.type === 'sell' ? { ...entry, quantity: 19 } : entry)
    const partial = measure(recordTransactions(account(), partialSale), AS_OF)
    expect(partial.endValue).toBeNull()
    expect(partial.reasons.join(' ')).toContain('sample endpoint prices do not reflect')
  })

  it('reports no rate of return for a holding bought on the valuation day', () => {
    const today = { ...recordTransactions(account(), [tx({ date: '2026-01-01' })]), prices: priced(100) }
    expect(measure(today)).toMatchObject({ gain: 0, modifiedDietz: null })
    const gifted = { ...recordTransactions(account(), [tx({ price: 0 })]), prices: priced(100) }
    expect(measure(gifted)).toMatchObject({ gain: 1000, moneyWeighted: null, modifiedDietz: null })
  })

  it('ignores transactions after the valuation date', () => {
    const future = tx({ date: '2027-01-01', quantity: 10, price: 100 })
    const historical = tx({ date: '2025-01-01', quantity: 10, price: 100 })
    const portfolio = {
      ...account({ positions: [{ ticker: 'ACME', quantity: 10 }], transactions: [historical, future] }),
      prices: priced(110),
    }
    const result = measure(portfolio, '2026-01-01')
    expect(result).toMatchObject({ start: '2025-01-01', endValue: null, gain: null, timeWeighted: null, moneyWeighted: null, modifiedDietz: null })
    expect(result.reasons.join(' ')).toContain('dated after')
  })

  it('does not withhold investment performance for a future deposit', () => {
    const purchase = tx({ date: '2025-01-01', quantity: 10, price: 100 })
    const deposit = tx({ date: '2027-01-01', ticker: '', type: 'deposit', quantity: 1, price: 500 })
    const portfolio = { ...account({ positions: [{ ticker: 'ACME', quantity: 10 }], transactions: [purchase, deposit] }), prices: priced(110) }
    expect(measure(portfolio, '2026-01-01')).toMatchObject({ endValue: 1100, gain: 100 })
  })

  it('does not set an investment start for cash-only activity', () => {
    const deposit = tx({ ticker: '', type: 'deposit', quantity: 1, price: 500 })
    expect(measure(account({ transactions: [deposit] }))).toMatchObject({ start: null, startValue: 0 })
  })

  it('ignores a leading deposit when selecting the first investment date', () => {
    const deposit = tx({ ticker: '', date: '2024-12-01', type: 'deposit', quantity: 1, price: 500 })
    const purchase = tx({ date: '2025-01-01', quantity: 10, price: 100 })
    const portfolio = { ...account({ transactions: [deposit, purchase] }), prices: priced(110) }
    expect(measure(portfolio).start).toBe('2025-01-01')
  })

  it('preserves transaction-first start behavior when opening holdings exist', () => {
    const purchase = tx({ date: '2025-01-02', quantity: 1, price: 100 })
    const portfolio = account({
      openings: [{ ticker: 'ARCL', quantity: 1 }],
      transactions: [purchase],
    })
    expect(measure(portfolio, AS_OF).start).toBe('2025-01-02')
  })

  it('uses the first available sample close for openings without transactions', () => {
    const portfolio = account({
      openings: [{ ticker: 'ARCL', quantity: 1 }],
      positions: [{ ticker: 'ARCL', quantity: 1 }],
    })
    expect(measure(portfolio, AS_OF).start).toBe(getCompany('ARCL')!.prices[0].date)
  })

  it('has no start date for unpriced openings without transactions', () => {
    const portfolio = account({
      openings: [{ ticker: 'UNKNOWN', quantity: 1 }],
      positions: [{ ticker: 'UNKNOWN', quantity: 1 }],
    })
    expect(measure(portfolio, AS_OF).start).toBeNull()
  })

  it('withholds results when a sale has no acquisition history', () => {
    const sold = tx({ type: 'sell', quantity: 10, price: 100 })
    const portfolio = { ...account({ transactions: [sold] }), prices: priced(100) }
    const result = measure(portfolio)
    expect(result).toMatchObject({ gain: null, timeWeighted: null, moneyWeighted: null, modifiedDietz: null })
    expect(result.reasons.join(' ')).toContain('no acquisition history')
  })
})

describe('computeNetWorth', () => {
  const settings: NetWorthSettings = {
    currency: 'USD',
    rates: { EUR: 1.1 },
    items: [
      { id: 'h', name: 'House', kind: 'asset', value: 1000, currency: 'EUR' },
      { id: 'm', name: 'Mortgage', kind: 'liability', value: 600, currency: 'USD' },
    ],
  }

  it('adds accounts, other assets and liabilities in one currency', () => {
    const eur = account({ id: 'b', currency: 'EUR', positions: [{ ticker: 'ACME', quantity: 2 }], prices: priced(50) })
    const result = computeNetWorth([eur], settings)
    expect(result).toMatchObject({ assets: 1310, liabilities: 600, total: 710, missing: [] })
    expect(result.lines.find((line) => line.key === 'm')?.converted).toBe(-600)
  })

  it('lists what is missing instead of assuming it', () => {
    const result = computeNetWorth([account({ currency: 'GBP', positions: [{ ticker: 'ACME', quantity: 2 }] })], settings)
    expect(result.missing).toEqual(['No price for ACME', 'No GBP to USD exchange rate'])
    expect(result.total).toBe(500)
    expect(computeNetWorth([account({ positions: [{ ticker: 'ARCL', quantity: 1 }] })], DEFAULT_NET_WORTH).total).toBeGreaterThan(100)
  })

  it('converts through the reporting currency', () => {
    expect(convert(settings, 5, 'GBP', 'GBP')).toBe(5)
    expect(convert(settings, 11, 'USD', 'EUR')).toBeCloseTo(10)
    expect(convert(settings, 1, 'GBP', 'USD')).toBeNull()
    expect(convert(settings, 1, 'USD', 'GBP')).toBeNull()
  })
})
