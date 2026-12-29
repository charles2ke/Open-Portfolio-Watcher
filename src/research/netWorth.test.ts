import { describe, expect, it } from 'vitest'
import { computeNetWorth, DEFAULT_NET_WORTH } from './netWorth'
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
