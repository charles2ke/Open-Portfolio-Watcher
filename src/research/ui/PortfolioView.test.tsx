import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { localDate } from '../format'
import { PortfolioView } from './PortfolioView'
import { DEFAULT_PROFILE, defaultPortfolio } from '../store'
import { NOT_AVAILABLE } from '../format'
import { getCompany } from '../universe'
import type { Portfolio } from '../types'

function renderView(overrides: Partial<Portfolio> = {}) {
  const onChangePortfolio = vi.fn()
  const onChangeProfile = vi.fn()
  const onOpenCompany = vi.fn()
  const onSaveReport = vi.fn()
  render(
    <PortfolioView
      portfolio={{ ...defaultPortfolio(), ...overrides }}
      profile={DEFAULT_PROFILE}
      onChangePortfolio={onChangePortfolio}
      onChangeProfile={onChangeProfile}
      onOpenCompany={onOpenCompany}
      onSaveReport={onSaveReport}
    />,
  )
  return { onChangePortfolio, onChangeProfile, onOpenCompany, onSaveReport }
}

describe('PortfolioView', () => {
  it('rejects an unusable position entry', async () => {
    const { onChangePortfolio } = renderView()
    await userEvent.click(screen.getByRole('button', { name: 'Add position' }))
    expect(screen.getByRole('status')).toHaveTextContent('Enter a known ticker and a positive quantity.')
    expect(onChangePortfolio).not.toHaveBeenCalled()
  })

  it('adds a new position and increases an existing one', async () => {
    const { onChangePortfolio } = renderView()
    await userEvent.type(screen.getByLabelText('Ticker'), 'cnvx')
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '10' } })
    await userEvent.click(screen.getByRole('button', { name: 'Add position' }))
    expect(screen.getByRole('status')).toHaveTextContent('CNVX added.')
    const added = onChangePortfolio.mock.calls[0][0] as Portfolio
    expect(added.positions.some((position) => position.ticker === 'CNVX')).toBe(true)
    expect(added.transactions).toHaveLength(1)
    expect(added.transactions?.[0].date).toBe(localDate())

    await userEvent.type(screen.getByLabelText('Ticker'), 'ARCL')
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } })
    await userEvent.click(screen.getByRole('button', { name: 'Add position' }))
    const increased = onChangePortfolio.mock.calls[1][0] as Portfolio
    expect(increased.positions.find((position) => position.ticker === 'ARCL')?.quantity).toBe(325)
  })

  it('shows fractional shares without rounding them away', () => {
    renderView({ positions: [{ ticker: 'ARCL', quantity: 1.25 }] })
    expect(screen.getByText('1.2500')).toBeInTheDocument()
  })

  it('removes a position, opens a company and edits cash and benchmark', async () => {
    const { onChangePortfolio, onOpenCompany } = renderView()
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0])
    const removed = onChangePortfolio.mock.calls[0][0] as Portfolio
    expect(removed.positions.some((position) => position.ticker === 'ARCL')).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'ARCL' }))
    expect(onOpenCompany).toHaveBeenCalledWith('ARCL')

    fireEvent.change(screen.getByLabelText('Cash'), { target: { value: '1000' } })
    expect((onChangePortfolio.mock.calls[1][0] as Portfolio).cash).toBe(1000)

    await userEvent.selectOptions(screen.getByLabelText('Benchmark'), 'all-equity')
    expect((onChangePortfolio.mock.calls[2][0] as Portfolio).benchmark).toBe('all-equity')
  })

  it('falls back to not-available statistics for an unknown benchmark', () => {
    renderView({ benchmark: '' })
    expect(screen.getByText('Benchmark expected return').parentElement).toHaveTextContent(NOT_AVAILABLE)
  })

  it('withholds total value when a holding requires unavailable FX conversion', () => {
    renderView({ positions: [{ ticker: 'VLGR', quantity: 10 }] })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByRole('row', { name: /VLGR/ })).toHaveTextContent(NOT_AVAILABLE)
  })

  it('withholds sample closes for surviving lots affected by a split', () => {
    renderView({
      positions: [{ ticker: 'ARCL', quantity: 2 }],
      transactions: [
        { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 100 },
        { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
      ],
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent(NOT_AVAILABLE)
    const positions = within(screen.getByRole('table', { name: 'Current positions' }))
    expect(positions.getByRole('row', { name: /ARCL/ })).toHaveTextContent(NOT_AVAILABLE)
  })

  it('uses a manual quote observed after the split for an affected holding', () => {
    renderView({
      cash: 0,
      positions: [{ ticker: 'ARCL', quantity: 2 }],
      transactions: [
        { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 100 },
        { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
      ],
      prices: { ARCL: { price: 42, currency: 'USD', asOf: '2025-07-02', source: 'Test' } },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('84 USD')
    expect(within(screen.getByRole('table', { name: 'Current positions' }))
      .getByRole('row', { name: /ARCL/ })).toHaveTextContent('42.00')
  })

  it('values saved account-currency prices while withholding unsupported risk and dividend metrics', async () => {
    const { onSaveReport } = renderView({
      currency: 'EUR',
      cash: 100,
      positions: [{ ticker: 'REAL', quantity: 3 }, { ticker: 'ARCL', quantity: 2 }],
      prices: {
        REAL: { price: 50, currency: 'EUR', asOf: '2026-09-18', source: 'Test' },
        ARCL: { price: 80, currency: 'EUR', asOf: '2026-09-18', source: 'Test' },
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('410 EUR')
    const positions = within(screen.getByRole('table', { name: 'Current positions' }))
    expect(positions.getByRole('row', { name: /REAL/ })).toHaveTextContent('150')
    expect(positions.getByRole('row', { name: /ARCL/ })).toHaveTextContent('160')
    expect(positions.getByRole('row', { name: /REAL/ })).toHaveTextContent('36.59%')
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText('Estimated annual income').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText(/Dividend income is unavailable/)).toHaveTextContent('REAL, ARCL')
    expect(screen.queryByRole('table', { name: 'Income by sector' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save risk report' }))
    expect(onSaveReport).toHaveBeenCalledWith(
      'Portfolio risk', null,
      expect.objectContaining({ omittedHoldings: 'REAL, ARCL', complete: 'false' }),
      expect.objectContaining({ totalValue: 410, beta: null }),
    )
  })

  it('shows all positions but withholds totals and dividend metrics when price coverage is incomplete', () => {
    renderView({
      positions: [{ ticker: 'AQFL', quantity: 1 }, { ticker: 'REAL', quantity: 2 }, { ticker: 'OTHER', quantity: 1 }],
      prices: {
        REAL: { price: 50, currency: 'USD', asOf: '2026-09-18', source: 'Test' },
        OTHER: { price: 30, currency: 'EUR', asOf: '2026-09-18', source: 'Test' },
      },
    })
    const positions = within(screen.getByRole('table', { name: 'Current positions' }))
    expect(positions.getByRole('row', { name: /REAL/ })).toHaveTextContent('100')
    expect(positions.getByRole('row', { name: /OTHER/ })).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText('Total value').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText(/cannot be valued/)).toHaveTextContent('OTHER')
    expect(screen.getByText('Weighted yield').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText(/Dividend income is unavailable/)).toHaveTextContent('REAL, OTHER')
  })

  it('does not report zero dividends for an unpriced real-only portfolio', () => {
    renderView({ positions: [{ ticker: 'REAL', quantity: 2 }] })
    expect(screen.getByText('Weighted yield').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText('Estimated annual income').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByText(/Dividend income is unavailable/)).toHaveTextContent('REAL')
  })

  it('uses a saved price instead of a sample price in the same currency', () => {
    renderView({
      cash: 0,
      positions: [{ ticker: 'ARCL', quantity: 2 }],
      prices: { ARCL: { price: 42, currency: 'USD', asOf: '2026-09-18', source: 'Test' } },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('84 USD')
    expect(screen.getByRole('row', { name: /ARCL/ })).toHaveTextContent('42.00')
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent(NOT_AVAILABLE)
  })

  it('keeps negative cash and labels it in the account currency', () => {
    renderView({ currency: 'EUR', positions: [], cash: -500 })
    expect(screen.getAllByText('Cash')[0].parentElement).toHaveTextContent('-500 EUR')
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('-500 EUR')
    expect(screen.getByRole('row', { name: /CASH/ })).toHaveTextContent('EUR')
    expect(screen.getByRole('row', { name: /CASH/ })).toHaveTextContent('-500')
  })

  it.each([0, -100])('withholds weights and saved risk metrics at net value %s', async (netValue) => {
    const company = getCompany('ARCL')!
    const price = company.prices[company.prices.length - 1].close
    const { onSaveReport } = renderView({
      positions: [{ ticker: 'ARCL', quantity: 1 }],
      cash: -price + netValue,
    })
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getByRole('row', { name: /ARCL/ })).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.queryByText('Rebalancing plan')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save risk report' }))
    expect(onSaveReport).toHaveBeenCalledWith(
      'Portfolio risk',
      null,
      expect.objectContaining({ riskUnavailableReason: 'Non-positive net value' }),
      expect.objectContaining({ totalValue: netValue, beta: null, complete: 'false' }),
    )
  })

  it('retains leveraged weights and risk for negative cash with positive equity', () => {
    const company = getCompany('ARCL')!
    const price = company.prices[company.prices.length - 1].close
    renderView({ positions: [{ ticker: 'ARCL', quantity: 2 }], cash: -price })
    const positions = within(screen.getByRole('table', { name: 'Current positions' }))
    expect(positions.getByRole('row', { name: /ARCL/ })).toHaveTextContent('200.00%')
    expect(positions.getByRole('row', { name: /CASH/ })).toHaveTextContent('-100.00%')
    expect(screen.getByText('Portfolio beta').parentElement).not.toHaveTextContent(NOT_AVAILABLE)
  })

  it('offers removal for every unknown or manually priced omitted holding', async () => {
    const { onChangePortfolio } = renderView({
      positions: [
        { ticker: 'REAL', quantity: 2 },
        { ticker: 'OTHR', quantity: 3 },
      ],
      prices: {
        OTHR: { price: 50, currency: 'USD', asOf: '2026-09-18', source: 'Test' },
      },
    })
    await userEvent.click(screen.getByRole('button', { name: 'Remove REAL' }))
    expect((onChangePortfolio.mock.calls[0][0] as Portfolio).positions).toEqual([
      { ticker: 'OTHR', quantity: 3 },
    ])

    await userEvent.click(screen.getByRole('button', { name: 'Remove OTHR' }))
    expect((onChangePortfolio.mock.calls[1][0] as Portfolio).positions).toEqual([
      { ticker: 'REAL', quantity: 2 },
    ])
  })

  it('saves a risk report', async () => {
    const { onSaveReport } = renderView({ positions: [{ ticker: 'ARCL', quantity: 10 }] })
    await userEvent.click(screen.getByRole('button', { name: 'Save risk report' }))
    expect(onSaveReport).toHaveBeenCalledWith(
      'Portfolio risk',
      null,
      expect.objectContaining({ positions: 1 }),
      expect.objectContaining({ beta: expect.any(Number) }),
    )
    expect(screen.getByRole('status')).toHaveTextContent('Risk report saved.')
  })

  it('marks a risk report incomplete and withholds metrics when a holding is omitted', async () => {
    const { onSaveReport } = renderView({
      positions: [{ ticker: 'REAL', quantity: 2 }],
    })
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent(NOT_AVAILABLE)
    await userEvent.click(screen.getByRole('button', { name: 'Save risk report' }))
    expect(onSaveReport).toHaveBeenCalledWith(
      'Portfolio risk',
      null,
      expect.objectContaining({ complete: 'false', omittedHoldings: 'REAL' }),
      expect.objectContaining({ complete: 'false', omittedHoldings: 'REAL', beta: null }),
    )
  })

  it('edits the investor profile and toggles alternatives', async () => {
    const { onChangeProfile } = renderView()
    fireEvent.change(screen.getByLabelText('Investment amount'), { target: { value: '50000' } })
    fireEvent.change(screen.getByLabelText('Horizon (years)'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Income requirement (%)'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('Liquidity reserve (%)'), { target: { value: '6' } })
    fireEvent.change(screen.getByLabelText('Monthly contribution'), { target: { value: '900' } })
    await userEvent.selectOptions(screen.getByLabelText('Risk tolerance'), 'aggressive')
    await userEvent.selectOptions(screen.getByLabelText('Account type'), 'tax-free')
    expect(onChangeProfile).toHaveBeenCalledTimes(7)

    await userEvent.click(screen.getByLabelText('Include alternatives'))
    expect(screen.getAllByText('Alternatives').length).toBeGreaterThan(0)
  })

  it('excludes holdings without dividend data from income analytics', () => {
    renderView({ positions: [{ ticker: 'NBLA', quantity: 100 }] })
    expect(screen.getByText(/No dividend data for/)).toHaveTextContent('partial')
  })

  it('reports unavailable liquidity for a cash-only portfolio', () => {
    renderView({ positions: [] })
    expect(screen.getByText('Days to liquidate').parentElement).toHaveTextContent(NOT_AVAILABLE)
  })

  it('lists recorded transactions', () => {
    renderView({
      transactions: [
        { id: 't1', date: '2026-09-01', ticker: 'ARCL', type: 'buy', quantity: 10, price: 180 },
      ],
    })
    expect(screen.getByText('2026-09-01')).toBeInTheDocument()
  })

  it('shows income analytics when every holding pays a dividend', () => {
    renderView({ positions: [{ ticker: 'AQFL', quantity: 100 }] })
    expect(screen.queryByText(/No dividend data for/)).toBeNull()
  })
})
