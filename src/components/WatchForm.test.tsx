import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WatchForm } from './WatchForm'
import type { Watch } from '../lib/types'

const existing: Watch[] = [
  {
    id: 'w1',
    symbol: 'AAPL',
    dipPercent: 5,
    risePercent: 5,
    channels: ['email'],
    email: 'ada@example.com',
    phone: '',
  },
]

function setup(watches: Watch[] = []) {
  const onAdd = vi.fn()
  render(<WatchForm watches={watches} onAdd={onAdd} />)
  return { onAdd }
}

describe('WatchForm', () => {
  it('adds a valid watch and resets the form', async () => {
    const { onAdd } = setup()
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'msft')
    await userEvent.clear(screen.getByLabelText('Alert on dip %'))
    await userEvent.type(screen.getByLabelText('Alert on dip %'), '3')
    await userEvent.clear(screen.getByLabelText('Alert on rise %'))
    await userEvent.type(screen.getByLabelText('Alert on rise %'), '4')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))

    expect(onAdd).toHaveBeenCalledWith({
      symbol: 'msft',
      dipPercent: 3,
      risePercent: 4,
      channels: ['email'],
      email: 'ada@example.com',
      phone: '',
    })
    expect(screen.getByLabelText('Ticker symbol')).toHaveValue('')
  })

  it('shows the destination field matching the selected channels', async () => {
    const { onAdd } = setup()
    await userEvent.click(screen.getByLabelText('Email'))
    expect(screen.queryByLabelText('Email address')).toBeNull()
    expect(screen.queryByLabelText('Phone number')).toBeNull()

    await userEvent.click(screen.getByLabelText('WhatsApp'))
    await userEvent.click(screen.getByLabelText('SMS'))
    expect(screen.getByLabelText('Phone number')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'TSLA')
    await userEvent.type(screen.getByLabelText('Phone number'), '+15551234567')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ channels: ['whatsapp', 'sms'], phone: '+15551234567' }),
    )
  })

  it('supports email and phone channels together', async () => {
    const { onAdd } = setup()
    await userEvent.click(screen.getByLabelText('WhatsApp'))
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'NVDA')
    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Phone number'), '+15551234567')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        channels: ['email', 'whatsapp'],
        email: 'ada@example.com',
        phone: '+15551234567',
      }),
    )
  })

  it('rejects an invalid draft', async () => {
    const { onAdd } = setup(existing)
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'aapl')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    expect(screen.getByRole('alert')).toHaveTextContent('already on your watchlist')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('rejects an invalid destination', async () => {
    const { onAdd } = setup()
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'MSFT')
    await userEvent.type(screen.getByLabelText('Email address'), 'not-an-email')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    expect(screen.getByRole('alert')).toHaveTextContent('valid email address')
    expect(onAdd).not.toHaveBeenCalled()
  })
})

describe('WatchForm ticker suggestions', () => {
  it('suggests tickers by symbol or company name and fills on click', async () => {
    const { onAdd } = setup()
    const input = screen.getByRole('combobox', { name: 'Ticker symbol' })
    expect(input).toHaveAttribute('aria-expanded', 'false')

    await userEvent.type(input, 'micro')
    expect(input).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(screen.getByRole('option', { name: /MSFT Microsoft/ }))
    expect(input).toHaveValue('MSFT')
    expect(input).toHaveFocus()
    expect(screen.queryByRole('listbox')).toBeNull()

    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'MSFT' }))
  })

  it('omits tickers already on the watchlist', async () => {
    setup(existing)
    await userEvent.type(screen.getByLabelText('Ticker symbol'), 'apple')
    expect(screen.queryByRole('option')).toBeNull()
  })

  it('supports keyboard navigation, selection and dismissal', async () => {
    setup()
    const input = screen.getByLabelText('Ticker symbol')
    await userEvent.type(input, 'goog')
    expect(screen.getAllByRole('option')).toHaveLength(2)

    await userEvent.keyboard('{ArrowUp}')
    expect(input).toHaveAttribute('aria-activedescendant', 'watch-symbol-option-1')
    await userEvent.keyboard('{ArrowDown}')
    expect(input).toHaveAttribute('aria-activedescendant', 'watch-symbol-option-0')
    expect(screen.getByRole('option', { name: /GOOG Alphabet Inc. Class C/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(input).toHaveAttribute('aria-activedescendant', 'watch-symbol-option-0')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    expect(input).toHaveValue('GOOGL')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()

    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input).not.toHaveAttribute('aria-activedescendant')

    await userEvent.type(input, 'X')
    expect(screen.queryByRole('option')).toBeNull()
    await userEvent.keyboard('{ArrowDown}{Escape}')
    expect(input).toHaveValue('GOOGLX')
  })

  it('closes suggestions on blur and submits with Enter when nothing is highlighted', async () => {
    const { onAdd } = setup()
    const input = screen.getByLabelText('Ticker symbol')
    await userEvent.type(input, 'tsla')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await userEvent.tab()
    expect(screen.queryByRole('listbox')).toBeNull()

    await userEvent.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await userEvent.click(input)
    await userEvent.keyboard('{Enter}')
    expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'tsla' }))
  })

  it('closes suggestions on Enter when submission fails validation', async () => {
    const { onAdd } = setup()
    const input = screen.getByLabelText('Ticker symbol')
    await userEvent.type(input, 'MSFT')
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(input).toHaveAttribute('aria-expanded', 'false')
    expect(input).toHaveValue('MSFT')
    expect(screen.getByRole('alert')).toHaveTextContent('valid email address')
    expect(onAdd).not.toHaveBeenCalled()
  })
})
