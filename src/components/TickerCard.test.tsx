import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TickerCard } from './TickerCard'
import type { Watch } from '../lib/types'

const watch: Watch = {
  id: 'w1', symbol: 'MSFT', dipPercent: 5, risePercent: 5, channels: ['email'], email: 'ada@example.com', phone: '',
}

it('labels a price that is not live and shows no alert for it', () => {
  const quote = {
    symbol: 'MSFT', price: 90, previousClose: 100, changePercent: -10, currency: 'USD', series: [100, 90],
    fallback: 'Stale: last known price.',
  }
  render(<TickerCard watch={watch} quote={quote} onRemove={vi.fn()} />)
  expect(screen.getByText('Stale: last known price. Alerts are paused.')).toBeInTheDocument()
  expect(screen.queryByRole('status')).toBeNull()
})
