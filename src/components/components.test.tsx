import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LoginScreen } from './LoginScreen'
import { SetupPage } from './SetupPage'
import { Header } from './Header'
import { ThemeToggle } from './ThemeToggle'
import { Sparkline } from './Sparkline'
import { AlertsPanel } from './AlertsPanel'
import { TickerCard } from './TickerCard'
import { WatchForm } from './WatchForm'
import type { Quote, User, Watch } from '../lib/types'

const user: User = { id: '1', name: 'Ada', email: 'ada@example.com', provider: 'google' }

const watch: Watch = {
  id: 'w1',
  symbol: 'MSFT',
  dipPercent: 5,
  risePercent: 5,
  channels: ['email', 'whatsapp'],
  email: 'ada@example.com',
  phone: '+15551234567',
}

const quote = (changePercent: number): Quote => ({
  symbol: 'MSFT',
  price: 123.456,
  previousClose: 120,
  changePercent,
  currency: 'USD',
  series: [120, 121, 123.456],
})

describe('LoginScreen', () => {
  it('offers Microsoft, Google and guest sign-in', async () => {
    const onSignIn = vi.fn()
    render(<LoginScreen onSignIn={onSignIn} />)
    await userEvent.click(screen.getByRole('button', { name: /Microsoft/ }))
    await userEvent.click(screen.getByRole('button', { name: /Google/ }))
    await userEvent.click(screen.getByRole('button', { name: /guest/ }))
    expect(onSignIn.mock.calls.flat()).toEqual(['microsoft', 'google', 'guest'])
  })
})

describe('SetupPage', () => {
  it('explains the setup steps and continues to the dashboard', async () => {
    const onComplete = vi.fn()
    render(<SetupPage onComplete={onComplete} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    await userEvent.click(screen.getByRole('button', { name: /Get started/ }))
    expect(onComplete).toHaveBeenCalledTimes(1)
  })
})

describe('ThemeToggle', () => {
  it('reflects the active theme', async () => {
    const onToggle = vi.fn()
    const { rerender } = render(<ThemeToggle theme="light" onToggle={onToggle} />)
    const button = screen.getByTestId('theme-toggle')
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(button)
    expect(onToggle).toHaveBeenCalled()
    rerender(<ThemeToggle theme="dark" onToggle={onToggle} />)
    expect(screen.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('Header', () => {
  it('shows the user and logs out', async () => {
    const onSignOut = vi.fn()
    render(<Header user={user} theme="dark" onToggleTheme={vi.fn()} onSignOut={onSignOut} />)
    expect(screen.getByTestId('current-user')).toHaveTextContent('Ada')
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(onSignOut).toHaveBeenCalled()
  })
})

describe('Sparkline', () => {
  it('renders a polyline for a series', () => {
    render(<Sparkline series={[1, 2, 3]} positive label="MSFT movement" />)
    const svg = screen.getByRole('img', { name: 'MSFT movement' })
    expect(svg).toHaveClass('sparkline--up')
    expect(svg.querySelectorAll('polyline')).toHaveLength(2)
  })

  it('renders nothing for an empty series', () => {
    render(<Sparkline series={[]} positive={false} label="empty" />)
    const svg = screen.getByRole('img', { name: 'empty' })
    expect(svg).toHaveClass('sparkline--down')
    expect(svg.querySelectorAll('polyline')).toHaveLength(0)
  })
})

describe('AlertsPanel', () => {
  it('shows an empty state', () => {
    render(<AlertsPanel alerts={[]} />)
    expect(screen.getByTestId('alerts-empty')).toBeInTheDocument()
  })

  it('lists triggered alerts', () => {
    render(
      <AlertsPanel
        alerts={[
          {
            symbol: 'MSFT',
            direction: 'dip',
            changePercent: -7,
            threshold: 5,
            channels: ['sms'],
            destinations: ['+15551234567'],
          },
        ]}
      />,
    )
    expect(screen.getByRole('listitem')).toHaveTextContent('MSFT dropped 7.00%')
  })

  it('shows the delivery status of an alert', () => {
    render(
      <AlertsPanel
        alerts={[
          {
            symbol: 'MSFT',
            direction: 'rise',
            changePercent: 9,
            threshold: 5,
            channels: ['email'],
            destinations: ['ada@example.com'],
          },
        ]}
        deliveries={{
          'MSFT:rise:5': {
            key: 'MSFT:rise:5',
            status: 'sent',
            detail: 'Delivered to ada@example.com.',
          },
        }}
      />,
    )
    expect(screen.getByTestId('alert-status-MSFT')).toHaveTextContent('Sent')
  })
})

const sent = (key: string) => ({ [key]: { key, status: 'sent' as const, detail: 'Delivered.' } })

describe('TickerCard', () => {
  it('only claims an alert was sent when the relay accepted it', () => {
    const held = { key: 'MSFT:rise:5', status: 'held' as const, detail: 'Quiet hours until 07:00.' }
    const detailed = {
      ...watch,
      targetAbove: 100,
      targetBelow: 200,
      cooldownMinutes: 15,
      quietStart: '22:00',
      quietEnd: '07:00',
    }
    render(
      <TickerCard watch={detailed} quote={quote(8)} deliveries={{ [held.key]: held }} onRemove={vi.fn()} />,
    )
    expect(screen.getAllByRole('status').map((node) => node.textContent)).toEqual([
      'Rise threshold crossed. Quiet hours until 07:00.',
      'Dip target threshold crossed.',
      'Rise target threshold crossed.',
    ])
    expect(
      screen.getByText('At or below 200 · At or above 100 · Cooldown 15 min · Quiet 22:00–07:00'),
    ).toBeInTheDocument()
  })

  it('shows a loading state without a quote', () => {
    render(<TickerCard watch={watch} onRemove={vi.fn()} />)
    expect(screen.getByText('Loading quote…')).toBeInTheDocument()
  })

  it('renders the price, channels and rise alert', () => {
    render(<TickerCard watch={watch} quote={quote(8)} deliveries={sent('MSFT:rise:5')} onRemove={vi.fn()} />)
    expect(screen.getByText(/123\.46/)).toBeInTheDocument()
    expect(screen.getByText(/8\.00%/)).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Rise alert sent to ada@example.com, +15551234567',
    )
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Email',
      'WhatsApp',
    ])
  })

  it('renders a dip alert', () => {
    render(<TickerCard watch={watch} quote={quote(-8)} deliveries={sent('MSFT:dip:5')} onRemove={vi.fn()} />)
    expect(screen.getByRole('status')).toHaveTextContent('Dip alert sent to')
  })

  it('renders no alert inside the thresholds', () => {
    render(<TickerCard watch={watch} quote={quote(1)} onRemove={vi.fn()} />)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('removes the ticker', async () => {
    const onRemove = vi.fn()
    render(<TickerCard watch={watch} quote={quote(1)} onRemove={onRemove} />)
    await userEvent.click(screen.getByRole('button', { name: /Remove MSFT/ }))
    expect(onRemove).toHaveBeenCalledWith('w1')
  })
})

describe('WatchForm alert options', () => {
  it('accepts fractional targets entered with a leading zero', async () => {
    const onAdd = vi.fn()
    render(<WatchForm watches={[]} onAdd={onAdd} />)
    await userEvent.type(screen.getByLabelText(/ticker symbol/i), 'MSFT')
    await userEvent.type(screen.getByLabelText(/email address/i), 'me@example.com')
    await userEvent.click(screen.getByText('Price targets, cooldown and quiet hours'))
    await userEvent.type(screen.getByLabelText(/price at or below/i), '0.5')
    await userEvent.type(screen.getByLabelText(/price at or above/i), '0.6')
    await userEvent.click(screen.getByRole('button', { name: /add/i }))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ targetBelow: 0.5, targetAbove: 0.6 }))
  })

  it('submits price targets, cooldown and quiet hours', () => {
    const onAdd = vi.fn()
    render(<WatchForm watches={[]} onAdd={onAdd} />)
    const set = (label: RegExp, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    set(/ticker symbol/i, 'MSFT')
    set(/email address/i, 'me@example.com')
    set(/price at or below/i, '90')
    set(/price at or below/i, '')
    set(/price at or below/i, '90')
    set(/price at or above/i, '110')
    set(/price at or above/i, '')
    set(/cooldown/i, '30')
    set(/quiet from/i, '22:00')
    set(/quiet until/i, '07:00')
    fireEvent.click(screen.getByRole('button', { name: /add/i }))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        targetBelow: 90,
        targetAbove: undefined,
        cooldownMinutes: 30,
        quietStart: '22:00',
        quietEnd: '07:00',
      }),
    )
  })
})
