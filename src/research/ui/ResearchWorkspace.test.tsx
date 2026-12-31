import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ResearchWorkspace } from './ResearchWorkspace'
import { RESEARCH_KEYS } from '../store'
import { NOT_AVAILABLE } from '../format'

function renderWorkspace() {
  render(<ResearchWorkspace alertsSlot={<p>Legacy price alerts</p>} onRestored={vi.fn()} />)
}

async function openModule(name: string) {
  await userEvent.click(within(screen.getByLabelText('Research modules')).getByRole('button', { name }))
}

async function searchAndOpen(ticker: string) {
  await userEvent.type(screen.getByLabelText('Search companies, tickers or exchanges'), ticker)
  const results = await screen.findAllByRole('button', { name: new RegExp(ticker) })
  const result = results.find((button) => button.className.includes('global-search__result'))
  await userEvent.click(result as HTMLElement)
}

describe('ResearchWorkspace', () => {
  it('navigates across every module without losing context', async () => {
    renderWorkspace()
    expect(screen.getByText('Legacy price alerts')).toBeInTheDocument()

    for (const name of ['Dashboard', 'Discover', 'Portfolio', 'Macro', 'Watchlists', 'Reports', 'Settings']) {
      await openModule(name)
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(name)
    }

    await openModule('Price Alerts')
    expect(screen.getByText('Legacy price alerts')).toBeInTheDocument()
  })

  it('opens a company from global search and keeps it selected', async () => {
    renderWorkspace()
    await searchAndOpen('ARCL')
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Company Research')

    await openModule('Dashboard')
    await openModule('Company Research')
    expect(screen.getAllByText(/ARCL/).length).toBeGreaterThan(0)
  })

  it('warns when portfolio changes cannot be stored', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    renderWorkspace()
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be saved')
    setItem.mockRestore()
    await userEvent.click(screen.getByRole('button', { name: 'New portfolio' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('warns when net-worth settings cannot be stored', async () => {
    localStorage.removeItem(RESEARCH_KEYS.netWorth)
    const setItem = Storage.prototype.setItem
    const mockedSetItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === RESEARCH_KEYS.netWorth) throw new Error('quota')
      setItem.call(this, key, value)
    })
    renderWorkspace()
    await openModule('Accounts & Tax')
    await userEvent.click(screen.getByRole('tab', { name: 'Net worth' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Emergency fund')
    await userEvent.type(screen.getByLabelText('Value'), '1000')
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('net-worth settings could not be saved')
    expect(localStorage.getItem(RESEARCH_KEYS.netWorth)).toBeNull()
    await userEvent.type(screen.getByLabelText('From currency'), 'eur')
    await userEvent.type(screen.getByLabelText('Rate in USD'), '1.2')
    await userEvent.click(screen.getByRole('button', { name: 'Save rate' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('net-worth settings could not be saved')
    expect(screen.getByLabelText('From currency')).toHaveValue('eur')
    expect(screen.getByLabelText('Rate in USD')).toHaveValue(1.2)
    mockedSetItem.mockRestore()
  })

  it('creates and switches portfolios', async () => {
    renderWorkspace()
    await userEvent.click(screen.getByRole('button', { name: 'New portfolio' }))
    const select = screen.getByLabelText('Portfolio')
    expect(screen.getByRole('option', { name: 'Portfolio 2' })).toBeInTheDocument()
    await userEvent.selectOptions(select, 'core')
    expect(select).toHaveValue('core')
  })

  it('saves a portfolio report and then deletes it', async () => {
    renderWorkspace()
    await openModule('Portfolio')
    await userEvent.click(screen.getByRole('button', { name: 'Save risk report' }))
    await openModule('Reports')
    expect(screen.getByText('Portfolio risk')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText(/Save a DCF, risk or screening analysis/)).toBeInTheDocument()
  })

  it('adds a security to a watchlist from the company page without duplicating it', async () => {
    renderWorkspace()
    await searchAndOpen('ARCL')
    const addButton = screen.getAllByRole('button', { name: /Add to/ })[0]
    await userEvent.click(addButton)
    await userEvent.click(addButton)
    await openModule('Watchlists')
    expect(screen.getAllByRole('button', { name: 'ARCL' })).toHaveLength(1)
  })

  it('saves a company report with the security provenance attached', async () => {
    renderWorkspace()
    await searchAndOpen('ARCL')
    await userEvent.click(screen.getByRole('tab', { name: 'Valuation' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save DCF as report' }))
    await openModule('Reports')
    expect(screen.getAllByText(/ARCL · DCF valuation/).length).toBeGreaterThan(0)
  })

  it('persists portfolio edits made in the portfolio module', async () => {
    renderWorkspace()
    await userEvent.click(screen.getByRole('button', { name: 'New portfolio' }))
    await openModule('Portfolio')
    fireEvent.change(screen.getByLabelText('Cash'), { target: { value: '1234' } })
    expect(screen.getByLabelText('Cash')).toHaveValue(1234)
  })

  it('saves and removes a screen from Discover', async () => {
    renderWorkspace()
    await openModule('Discover')
    await userEvent.type(screen.getByLabelText('Save this screen as'), 'Quality growth')
    await userEvent.click(screen.getByRole('button', { name: 'Save screen' }))
    expect(screen.getByText('Quality growth')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.queryByText('Quality growth')).toBeNull()
  })

  it('falls back to the first portfolio when the selected id is unknown', () => {
    renderWorkspace()
    const select = screen.getByLabelText('Portfolio')
    fireEvent.change(select, { target: { value: 'does-not-exist' } })
    expect(select).toHaveValue('core')
  })

  it('uses the starter portfolio but keeps explicitly empty watchlists empty', async () => {
    localStorage.setItem(RESEARCH_KEYS.portfolios, '[]')
    localStorage.setItem(RESEARCH_KEYS.watchlists, '[]')
    renderWorkspace()
    expect(screen.getByRole('option', { name: 'Core portfolio' })).toBeInTheDocument()
    await openModule('Watchlists')
    expect(screen.getByText('0 lists')).toBeInTheDocument()
  })

  it('imports into the current or a new account and undoes only that account', async () => {
    renderWorkspace()
    const upload = async (ticker: string) => {
      const csv = 'Date,Type,Ticker,Quantity,Price\n2025-01-02,Buy,' + ticker + ',1.5,100'
      await userEvent.upload(screen.getByLabelText('CSV file'), new File([csv], 't.csv', { type: 'text/csv' }))
      await screen.findByText(/1 new/)
    }
    await userEvent.click(screen.getByRole('button', { name: 'New portfolio' }))
    await openModule('Accounts & Tax')
    await upload('REAL')
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
    await openModule('Portfolio')
    expect(screen.getByText(/cannot be valued in .*REAL/)).toBeInTheDocument()
    const realRow = within(screen.getByRole('table', { name: 'Current positions' })).getByRole('row', { name: /REAL/ })
    expect(within(realRow).getAllByRole('cell')[3]).toHaveTextContent(NOT_AVAILABLE)
    expect(screen.getAllByText('1.5000').length).toBeGreaterThan(0)

    await openModule('Accounts & Tax')
    await upload('OTHR')
    await userEvent.selectOptions(screen.getByLabelText('Import into'), 'new')
    await userEvent.type(screen.getByLabelText('Account name'), 'Euro')
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
    expect(screen.getAllByRole('option', { name: 'Euro' }).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByRole('option', { name: 'Euro' })).toBeNull()

    await openModule('Accounts & Tax')
    await userEvent.selectOptions(screen.getByLabelText('Portfolio'), 'Portfolio 2')
    await userEvent.click(screen.getByRole('tab', { name: 'Activity' }))
    await userEvent.type(screen.getByLabelText('Security'), 'REAL')
    await userEvent.type(screen.getByLabelText('New shares per share held'), '2')
    await userEvent.click(screen.getByRole('button', { name: 'Record' }))
    expect(screen.getByText('2 new per share held')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryByText('2 new per share held')).toBeNull()
  })
})
