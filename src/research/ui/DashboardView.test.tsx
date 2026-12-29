import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DashboardView } from './DashboardView'
import { defaultPortfolio, defaultWatchlists } from '../store'
import { createReport } from '../reports'
import { getCompany } from '../universe'
import type { SavedScreen } from '../screener'
import type { Portfolio, ResearchAlert, ResearchReport } from '../types'

const companyReport: ResearchReport = createReport({
  id: 'r1',
  title: 'Arclight deep dive',
  module: 'company',
  ticker: 'ARCL',
  createdAt: '2026-09-18T10:00:00.000Z',
  assumptions: {},
  snapshot: {},
  sources: [getCompany('ARCL')!.provenance],
})

const portfolioReport: ResearchReport = createReport({
  id: 'r2',
  title: 'Portfolio review',
  module: 'portfolio',
  ticker: null,
  createdAt: '2026-09-17T10:00:00.000Z',
  assumptions: {},
  snapshot: {},
  sources: [],
})

const screen1: SavedScreen = {
  id: 's1',
  name: 'Quality growth',
  criteria: {},
  createdAt: '2026-09-16T10:00:00.000Z',
}

const alert: ResearchAlert = {
  id: 'a1',
  type: 'concentration',
  subject: 'ARCL',
  message: 'exceeds 20% of the portfolio',
  severity: 'warning',
}

function renderDashboard(overrides: Partial<ComponentProps<typeof DashboardView>> = {}) {
  const onOpenCompany = vi.fn()
  const onNavigate = vi.fn()
  render(
    <DashboardView
      portfolio={defaultPortfolio()}
      watchlists={defaultWatchlists()}
      reports={[companyReport, portfolioReport]}
      screens={[screen1]}
      alerts={[alert]}
      onOpenCompany={onOpenCompany}
      onNavigate={onNavigate}
      {...overrides}
    />,
  )
  return { onOpenCompany, onNavigate }
}

describe('DashboardView', () => {
  it('renders reports, screens and alerts, and wires callbacks', async () => {
    const { onOpenCompany, onNavigate } = renderDashboard()

    expect(screen.getByText('Arclight deep dive')).toBeInTheDocument()
    expect(screen.getByText('Quality growth')).toBeInTheDocument()
    expect(screen.getByText(/exceeds 20%/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Open portfolio' }))
    expect(onNavigate).toHaveBeenCalledWith('portfolio')

    await userEvent.click(screen.getByRole('button', { name: 'Arclight deep dive' }))
    expect(onOpenCompany).toHaveBeenCalledWith('ARCL')

    await userEvent.click(screen.getByRole('button', { name: 'Portfolio review' }))
    expect(onNavigate).toHaveBeenCalledWith('reports')

    await userEvent.click(screen.getByRole('button', { name: 'Quality growth' }))
    expect(onNavigate).toHaveBeenCalledWith('discover')

    await userEvent.click(screen.getByRole('button', { name: 'Screen the universe' }))
    await userEvent.click(screen.getByRole('button', { name: 'Macro exposure' }))
    await userEvent.click(screen.getByRole('button', { name: 'Research reports' }))
    expect(onNavigate).toHaveBeenCalledWith('macro')

    const watchButton = screen.getAllByRole('button', { name: 'CNVX' })[0]
    await userEvent.click(watchButton)
    expect(onOpenCompany).toHaveBeenCalledWith('CNVX')

    for (const button of screen.getAllByRole('button', { name: 'ORBP' })) await userEvent.click(button)
    expect(onOpenCompany).toHaveBeenCalledWith('ORBP')
    expect(screen.getByText('Total value').parentElement).not.toHaveTextContent('Not available')
  })

  it('shows empty states when reports, screens and alerts are absent', () => {
    renderDashboard({ reports: [], screens: [], alerts: [] })
    expect(screen.getByText('No alert rules have triggered.')).toBeInTheDocument()
    expect(screen.getByText('Saved analyses appear here.')).toBeInTheDocument()
    expect(screen.getByText('Save a screen in Discover to reuse it here.')).toBeInTheDocument()
  })

  it('uses the ARCL provenance fallback when the portfolio has no positions', () => {
    const emptyPortfolio: Portfolio = { ...defaultPortfolio(), positions: [] }
    renderDashboard({
      portfolio: emptyPortfolio,
      watchlists: [{ id: 'w', name: 'W', tickers: ['NOPE', 'ARCL'] }],
    })
    expect(screen.getByText('Portfolio value')).toBeInTheDocument()
    expect(document.querySelector('.provenance')).toBeInTheDocument()
  })

  it('uses the account currency for cash and total value', () => {
    renderDashboard({
      portfolio: { ...defaultPortfolio(), currency: 'EUR', positions: [], cash: 1250 },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('1,250 EUR')
    expect(screen.getByText('Cash').parentElement).toHaveTextContent('1,250 EUR')
  })

  it('does not present a partial valuation or risk metrics as a full portfolio', () => {
    renderDashboard({
      portfolio: { ...defaultPortfolio(), positions: [{ ticker: 'UNPRICED', quantity: 3 }] },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText(/cannot be valued/)).toHaveTextContent('UNPRICED')
  })

  it('withholds the sample close for a surviving split-affected holding', () => {
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        cash: 0,
        positions: [{ ticker: 'ARCL', quantity: 2 }],
        transactions: [
          { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 100 },
          { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
        ],
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText(/cannot be valued/)).toHaveTextContent('ARCL')
  })

  it('uses a manual quote observed after the split for an affected holding', () => {
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        cash: 0,
        positions: [{ ticker: 'ARCL', quantity: 2 }],
        transactions: [
          { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 1, price: 100 },
          { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
        ],
        prices: { ARCL: { price: 42, currency: 'USD', asOf: '2025-07-02', source: 'Test' } },
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('84 USD')
  })

  it('withholds the total when only part of the manual-price coverage is available', () => {
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        currency: 'EUR',
        cash: 100,
        positions: [{ ticker: 'REAL', quantity: 2 }, { ticker: 'MISSING', quantity: 1 }],
        prices: {
          REAL: { price: 50, currency: 'EUR', asOf: '2026-09-18', source: 'Entered by you' },
        },
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText(/cannot be valued/)).toHaveTextContent('MISSING')
    expect(screen.getByText(/cannot be valued/)).not.toHaveTextContent('REAL')
  })

  it('values manual account-currency prices without inventing risk histories', () => {
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        currency: 'EUR',
        cash: 100,
        positions: [{ ticker: 'REAL', quantity: 3 }, { ticker: 'ARCL', quantity: 2 }],
        prices: {
          REAL: { price: 50, currency: 'EUR', asOf: '2026-09-18', source: 'Entered by you' },
          ARCL: { price: 80, currency: 'EUR', asOf: '2026-09-18', source: 'Entered by you' },
        },
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('410 EUR')
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText(/sample price histories do not support/)).toHaveTextContent('REAL, ARCL')
    expect(screen.queryByText(/cannot be valued/)).not.toBeInTheDocument()
  })

  it('does not combine an account-currency manual price with an unconverted foreign price', () => {
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        currency: 'EUR',
        positions: [{ ticker: 'REAL', quantity: 3 }, { ticker: 'OTHR', quantity: 2 }],
        prices: {
          REAL: { price: 50, currency: 'EUR', asOf: '2026-09-18', source: 'Entered by you' },
          OTHR: { price: 80, currency: 'USD', asOf: '2026-09-18', source: 'Entered by you' },
        },
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText(/cannot be valued/)).toHaveTextContent('OTHR')
    expect(screen.getByText(/cannot be valued/)).not.toHaveTextContent('REAL')
  })

  it('combines sample and manual valuations when both are in the account currency', () => {
    const company = getCompany('ARCL')!
    const price = company.prices[company.prices.length - 1].close
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        cash: 100,
        positions: [{ ticker: 'ARCL', quantity: 1 }, { ticker: 'REAL', quantity: 2 }],
        prices: {
          REAL: { price: 50, currency: 'USD', asOf: '2026-09-18', source: 'Entered by you' },
        },
      },
    })
    expect(screen.getByText('Total value').parentElement).toHaveTextContent(
      `${(price + 200).toLocaleString('en-US', { maximumFractionDigits: 0 })} USD`,
    )
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent('Not available')
  })

  it.each([0, -100])('withholds risk metrics at net value %s', (netValue) => {
    const company = getCompany('ARCL')!
    const price = company.prices[company.prices.length - 1].close
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        positions: [{ ticker: 'ARCL', quantity: 1 }],
        cash: -price + netValue,
      },
    })
    expect(screen.getByText('Portfolio beta').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText('Annualised volatility').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText('Max drawdown').parentElement).toHaveTextContent('Not available')
    expect(screen.getByText(/require positive net value/)).toBeInTheDocument()
  })

  it('retains risk metrics for negative cash with positive equity', () => {
    const company = getCompany('ARCL')!
    const price = company.prices[company.prices.length - 1].close
    renderDashboard({
      portfolio: {
        ...defaultPortfolio(),
        positions: [{ ticker: 'ARCL', quantity: 2 }],
        cash: -price,
      },
    })
    expect(screen.getByText('Portfolio beta').parentElement).not.toHaveTextContent('Not available')
    expect(screen.queryByText(/require positive net value/)).not.toBeInTheDocument()
  })
})
