import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { recordTransactions } from '../ledger'
import { DEFAULT_NET_WORTH } from '../netWorth'
import { PerformancePanel } from './PerformancePanel'
import type { Portfolio } from '../types'

describe('PerformancePanel', () => {
  it('renders measured returns when values are available', () => {
    const portfolio: Portfolio = {
      id: 'performance-test',
      name: 'Broker',
      cash: 0,
      benchmark: 'balanced-60-40',
      positions: [],
      transactions: [],
    }
    const recorded = recordTransactions(portfolio, [{
      id: 'buy',
      date: '2025-01-01',
      ticker: 'ACME',
      type: 'buy',
      quantity: 10,
      price: 100,
      currency: 'USD',
    }])
    const valued = {
      ...recorded,
      prices: { ACME: { price: 110, currency: 'USD', asOf: '2026-01-01', source: 'You' } },
    }
    render(<PerformancePanel portfolio={valued} settings={DEFAULT_NET_WORTH} today="2026-01-01" />)

    expect(within(screen.getByText('Money-weighted return (IRR)').parentElement!).getByText('10.00%'))
      .toBeInTheDocument()
    expect(within(screen.getByText('Modified Dietz return').parentElement!).getByText('10.00%'))
      .toBeInTheDocument()
  })

  it('labels the period of a sample-only account that ends at the last sample close', () => {
    const portfolio: Portfolio = {
      id: 'sample',
      name: 'Sample',
      cash: 0,
      benchmark: 'balanced-60-40',
      positions: [{ ticker: 'ARCL', quantity: 1 }],
      transactions: [],
    }
    render(<PerformancePanel portfolio={portfolio} settings={DEFAULT_NET_WORTH} today="2027-01-01" />)

    expect(screen.getByText(/to 2026-09-18 \(last sample close\)/)).toBeInTheDocument()
    expect(screen.getByText('Time-weighted return').parentElement).not.toHaveTextContent('Not available')
  })
})
