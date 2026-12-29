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
})
