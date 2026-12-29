import { describe, expect, it } from 'vitest'
import { computeNetWorth, DEFAULT_NET_WORTH, holdingValuationPrice } from './netWorth'
import { getCompany } from './universe'
import type { Portfolio } from './types'

const portfolio = (id: string, cash: number): Portfolio => ({
  id,
  name: id,
  cash,
  benchmark: 'balanced-60-40',
  positions: [],
  transactions: [],
  currency: 'USD',
})

describe('net worth', () => {
  it('uses the latest related corporate action to assess a manual quote date', () => {
    const manual = { price: 42, currency: 'USD', asOf: '2025-07-02', source: 'Entered by you' }
    const account: Portfolio = {
      ...portfolio('renamed', 0),
      positions: [{ ticker: 'NEW', quantity: 2 }],
      prices: { NEW: manual },
      transactions: [
        { id: 'rename', date: '2025-07-01', ticker: 'OLD', newTicker: 'NEW', type: 'ticker-change', quantity: 0, price: 0 },
        { id: 'split', date: '2025-07-03', ticker: 'NEW', type: 'split', quantity: 0, price: 0, ratio: 2 },
      ],
    }
    expect(holdingValuationPrice(account, 'NEW', new Set(['NEW']))).toBeNull()
    account.prices!.NEW = { ...manual, asOf: '2025-07-03' }
    expect(holdingValuationPrice(account, 'NEW', new Set(['NEW']))).toEqual(account.prices!.NEW)
  })

  it('withholds sample closes for holdings whose surviving lots were action-affected', () => {
    const split: Portfolio = {
      ...portfolio('split', 0),
      positions: [{ ticker: 'ARCL', quantity: 2 }],
      transactions: [
        { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 100 },
        { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
      ],
    }

    const worth = computeNetWorth([split], DEFAULT_NET_WORTH)
    expect(worth.lines[0]).toMatchObject({
      name: 'ARCL',
      value: null,
      converted: null,
      source: 'Not available',
    })
    expect(worth.missing).toContain('No price for ARCL')

    const priced = computeNetWorth([{
      ...split,
      prices: { ARCL: { price: 42, currency: 'USD', asOf: '2025-07-02', source: 'Entered by you' } },
    }], DEFAULT_NET_WORTH)
    expect(priced.lines[0]).toMatchObject({ value: 84, converted: 84 })

    const olderOverride = computeNetWorth([{
      ...split,
      prices: { ARCL: { price: 42, currency: 'USD', asOf: '2025-06-30', source: 'Entered by you' } },
    }], DEFAULT_NET_WORTH)
    expect(olderOverride.lines[0]).toMatchObject({ value: null, converted: null })
  })

  it('uses the sample close when no action-affected lots survive', () => {
    const portfolioAfterReentry: Portfolio = {
      ...portfolio('reentry', 0),
      positions: [{ ticker: 'ARCL', quantity: 1 }],
      transactions: [
        { id: 'buy-before', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 100 },
        { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
        { id: 'sell', date: '2025-08-01', ticker: 'ARCL', type: 'sell', quantity: 2, price: 50 },
        { id: 'buy-after', date: '2025-08-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 60 },
      ],
    }

    const worth = computeNetWorth([portfolioAfterReentry], DEFAULT_NET_WORTH)
    const company = getCompany('ARCL')!
    const sampleClose = company.prices[company.prices.length - 1].close
    expect(worth.lines[0]).toMatchObject({ value: sampleClose, converted: sampleClose })
  })

  it('counts negative cash as a liability and positive cash as an asset', () => {
    const worth = computeNetWorth([portfolio('overdrawn', -350), portfolio('cash', 200)], DEFAULT_NET_WORTH)

    expect(worth.lines.map(({ kind, value, converted }) => ({ kind, value, converted }))).toEqual([
      { kind: 'liability', value: 350, converted: -350 },
      { kind: 'cash', value: 200, converted: 200 },
    ])
    expect(worth.assets).toBe(200)
    expect(worth.liabilities).toBe(350)
    expect(worth.total).toBe(-150)
  })

  it('converts zero foreign values without a rate but still reports nonzero and unpriced values', () => {
    const eur = { ...portfolio('eur', 0), currency: 'EUR' }
    const empty = computeNetWorth([eur], DEFAULT_NET_WORTH)
    expect(empty.lines[0].converted).toBe(0)
    expect(empty.missing).toEqual([])
    const worth = computeNetWorth([eur], {
      ...DEFAULT_NET_WORTH,
      items: [
        { id: 'zero', name: 'Zero', kind: 'liability', value: 0, currency: 'GBP' },
        { id: 'positive', name: 'Positive', kind: 'asset', value: 10, currency: 'CHF' },
      ],
    })

    expect(worth.lines.map((line) => line.converted)).toEqual([0, 0, null])
    expect(worth.missing).toEqual(['No CHF to USD exchange rate'])

    const unpriced = computeNetWorth([{ ...eur, positions: [{ ticker: 'UNKNOWN', quantity: 1 }] }], DEFAULT_NET_WORTH)
    expect(unpriced.lines[0].converted).toBeNull()
    expect(unpriced.missing).toEqual(['No price for UNKNOWN'])
  })
})
