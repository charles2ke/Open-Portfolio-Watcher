import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AccountsView } from './AccountsView'
import { NetWorthPanel } from './NetWorthPanel'
import { MAX_CSV_BYTES } from '../csvImport'
import { NOT_AVAILABLE } from '../format'
import { DEFAULT_NET_WORTH } from '../netWorth'
import { loadImportMappings, loadNetWorth } from '../store'
import type { Portfolio } from '../types'

const empty: Portfolio = {
  id: 'p1', name: 'Broker', cash: 1000, benchmark: 'balanced-60-40', positions: [], transactions: [], currency: 'USD',
}
const held: Portfolio = {
  ...empty,
  positions: [{ ticker: 'REAL', quantity: 10 }],
  transactions: [{ id: 't1', date: '2025-01-02', ticker: 'REAL', type: 'buy', quantity: 10, price: 100 }],
}

const CSV = [
  'Date,Type,Ticker,Quantity,Price,Fee',
  '2025-01-02,Buy,REAL,10,100,5',
  '2025-06-02,Sell,REAL,4,150,2',
  'bad,Buy,REAL,1,1,0',
].join('\n')

let latest: Portfolio[]

function Harness({ start }: { start: Portfolio }) {
  const [all, setAll] = useState([start])
  const [id, setId] = useState(start.id)
  useEffect(() => {
    latest = all
  }, [all])
  return (
    <AccountsView
      portfolio={all.find((entry) => entry.id === id) ?? all[0]}
      portfolios={all}
      onSave={(next) => {
        setAll(all.some((entry) => entry.id === next.id) ? all.map((entry) => (entry.id === next.id ? next : entry)) : [...all, next])
        setId(next.id)
      }}
      onUndo={(target, previous) =>
        setAll(previous ? all.map((entry) => (entry.id === target ? previous : entry)) : all.filter((entry) => entry.id !== target))
      }
    />
  )
}

const show = (start: Portfolio = empty) => render(<Harness start={start} />)
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))
const openTab = (name: string) => userEvent.click(screen.getByRole('tab', { name }))
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const upload = (contents: string) =>
  userEvent.upload(screen.getByLabelText('CSV file'), new File([contents], 'trades.csv', { type: 'text/csv' }))

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Import', () => {
  it('previews, imports, remembers the mapping, finds duplicates and undoes', async () => {
    show()
    await upload(CSV)
    expect(await screen.findByText('2 new, 0 already recorded, 1 with errors.')).toBeInTheDocument()
    const rows = within(screen.getByRole('table', { name: 'Import preview' })).getAllByRole('row')
    expect(rows[1]).toHaveTextContent('error')
    expect(latest[0].transactions).toHaveLength(0)

    await userEvent.click(screen.getByLabelText(/update the account’s cash balance/))
    await click('Import 2 transactions')
    expect(latest[0].positions).toEqual([{ ticker: 'REAL', quantity: 6 }])
    expect(latest[0].cash).toBe(1000 - 1005 + 598)
    expect(loadImportMappings().p1.columns.ticker).toBe('Ticker')

    await upload(CSV)
    expect(await screen.findByText('0 new, 2 already recorded, 1 with errors.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import 0 transactions' })).toBeDisabled()

    await click('Undo')
    expect(latest[0]).toEqual(empty)
  })

  it('will not move cash by an unknown amount', async () => {
    show()
    await upload('Date,Type,Ticker,Quantity,Price,Currency\n2025-01-02,Buy,REAL,1,10,EUR')
    await screen.findByText(/1 new/)
    await userEvent.click(screen.getByLabelText(/update the account’s cash balance/))
    expect(screen.getByRole('alert')).toHaveTextContent('1 transaction without an exchange rate')
    expect(screen.getByRole('button', { name: 'Import 1 transaction' })).toBeDisabled()
  })

  it('creates an account and removes it again on undo', async () => {
    show()
    await upload(CSV)
    await screen.findByText(/2 new/)
    await userEvent.selectOptions(screen.getByLabelText('Import into'), 'A new account')
    expect(screen.getByText(/Enter an account name/)).toBeInTheDocument()
    fill('Account name', 'Euro')
    fill('Account currency', 'eu')
    expect(screen.getByRole('button', { name: 'Import 2 transactions' })).toBeDisabled()
    fill('Account currency', 'eur')
    await click('Import 2 transactions')
    expect(latest[1]).toMatchObject({ name: 'Euro', currency: 'EUR', cash: 0 })
    await click('Undo')
    expect(latest).toEqual([empty])
  })

  it('lets every part of the mapping be changed', async () => {
    show()
    await upload(CSV)
    await screen.findByText(/2 new/)
    await userEvent.selectOptions(screen.getByLabelText('Date format'), 'dmy')
    expect(screen.getByText(/0 new/)).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('File layout'), 'us-broker')
    expect(screen.getByText(/Choose a column for: /)).toHaveTextContent('Type')
    await userEvent.selectOptions(screen.getByLabelText('File layout'), 'generic')
    await userEvent.selectOptions(screen.getByLabelText('Decimal separator'), ',')
    await userEvent.selectOptions(screen.getByLabelText('Date column (required)'), 'Not in the file')
    expect(screen.getByText('Choose a column for: Date.')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Date column (required)'), 'Date')
    expect(screen.getByText(/2 new/)).toBeInTheDocument()
  })

  it('uses the selected layout when opening a replacement file', async () => {
    show()
    await upload(CSV)
    await screen.findByText(/2 new/)
    await userEvent.selectOptions(screen.getByLabelText('File layout'), 'us-broker')
    await upload('Date,Action,Symbol,Quantity,Price\n12/31/2025,Buy,REAL,1,10')
    expect(await screen.findByText('1 new, 0 already recorded, 0 with errors.')).toBeInTheDocument()
    expect(screen.getByLabelText('File layout')).toHaveValue('us-broker')
    expect(screen.getByLabelText('Date format')).toHaveValue('mdy')
  })

  it('explains unusable files', async () => {
    show()
    const input = screen.getByLabelText('CSV file')
    await upload('Date,Type\n')
    expect(await screen.findByRole('alert')).toHaveTextContent('no data rows')
    await upload('Date,Type\n2025-01-02,"Buy')
    expect(await screen.findByRole('alert')).toHaveTextContent('Unterminated quoted field starting on line 2.')
    const large = new File(['x'], 'large.csv')
    Object.defineProperty(large, 'size', { value: MAX_CSV_BYTES + 1 })
    fireEvent.change(input, { target: { files: [large] } })
    expect(screen.getByRole('alert')).toHaveTextContent('too large')
    fireEvent.change(input, { target: { files: [] } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('limits a long preview and warns about sample tickers', async () => {
    show()
    const lines = Array.from({ length: 201 }, (_, index) => `2025-01-02,Buy,ARCL,${index + 1},10,0`)
    await upload(['Date,Type,Ticker,Quantity,Price,Fee', ...lines].join('\n'))
    expect(await screen.findByText('Showing 200 of 201 rows, errors first.')).toBeInTheDocument()
    expect(screen.getByText(/fictional companies/)).toBeInTheDocument()
  })
})

describe('Activity', () => {
  it('rejects future-dated activity before it changes the account', async () => {
    show(held)
    await openTab('Activity')
    fill('Date', '9999-12-31')
    fill('Security', 'REAL')
    fill('New shares per share held', '2')
    await click('Record')
    expect(screen.getByRole('alert')).toHaveTextContent('Future-dated activity cannot be recorded yet.')
    expect(latest[0]).toEqual(held)
  })

  it('applies a split to shares and shows it in the history', async () => {
    show(held)
    await openTab('Activity')
    await click('Record')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fill('Security', 'real')
    fill('New shares per share held', '4')
    await click('Record')
    expect(latest[0].positions).toEqual([{ ticker: 'REAL', quantity: 40 }])
    expect(screen.getByRole('status')).toHaveTextContent('recorded')
    expect(screen.getByRole('table', { name: 'Account history' })).toHaveTextContent('4 new per share held')
  })

  it('records the other corporate actions', async () => {
    show(held)
    await openTab('Activity')
    const history = () => screen.getByRole('table', { name: 'Account history' })
    const select = (type: string) => userEvent.selectOptions(screen.getByLabelText('Activity'), type)

    await select('spin-off')
    fill('Security', 'REAL')
    fill('New security', 'SPUN')
    fill('New shares per share held', '0.5')
    await click('Record')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fill('Cost basis moved (%)', '20')
    await click('Record')
    expect(history()).toHaveTextContent('20.00% of cost')

    await select('ticker-change')
    fill('Security', 'REAL')
    fill('New security', 'NEWT')
    await click('Record')
    expect(history()).toHaveTextContent('Now NEWT')

    await select('merger')
    fill('Security', 'NEWT')
    fill('New security', 'BIGC')
    fill('New shares per share held', '2')
    await click('Record')
    expect(history()).toHaveTextContent('Into BIGC')
    expect(latest[0].positions).toEqual(
      expect.arrayContaining([{ ticker: 'BIGC', quantity: 20 }, { ticker: 'SPUN', quantity: 5 }]),
    )
  })

  it('records trades, dividends and cash, with or without moving the balance', async () => {
    show(held)
    await openTab('Activity')
    const select = (type: string) => userEvent.selectOptions(screen.getByLabelText('Activity'), type)
    await select('dividend')
    fill('Date', '2025-03-03')
    fill('Security', 'REAL')
    fill('Total amount', '50')
    fill('Tax withheld', '5')
    await click('Record')
    expect(latest[0].cash).toBe(1045)

    await select('buy')
    fill('Security', 'REAL')
    fill('Shares', '1')
    fill('Price per share', '80')
    fill('Transaction currency', 'eur')
    await click('Record')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the exchange rate')
    expect(latest[0].cash).toBe(1045)
    fill('Exchange rate to account currency', '1.1')
    await userEvent.click(screen.getByLabelText('Update the cash balance'))
    await click('Record')
    expect(latest[0].cash).toBe(1045)
    expect(latest[0].transactions.at(-1)).toMatchObject({ currency: 'EUR', fxRate: 1.1 })

    await select('deposit')
    expect(screen.queryByLabelText('Security')).toBeNull()
    await click('Record')
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('rejects a backdated ticker change that would oversell a linked security later', async () => {
    const start: Portfolio = {
      ...empty,
      transactions: [
        { id: 'buy', date: '2024-01-02', ticker: 'REAL', type: 'buy', quantity: 10, price: 100 },
        { id: 'sell', date: '2024-03-02', ticker: 'REAL', type: 'sell', quantity: 10, price: 100 },
      ],
    }
    show(start)
    await openTab('Activity')
    await userEvent.selectOptions(screen.getByLabelText('Activity'), 'ticker-change')
    fill('Date', '2024-02-02')
    fill('Security', 'REAL')
    fill('New security', 'NEXT')
    await click('Record')

    expect(screen.getByRole('alert')).toHaveTextContent('would leave more shares sold than were held')
    expect(latest[0].transactions).toEqual(start.transactions)
    expect(latest[0].cash).toBe(start.cash)
  })

  it('rejects a backdated sale that makes a later recorded sale oversell without updating cash', async () => {
    const start: Portfolio = {
      ...empty,
      transactions: [
        { id: 'buy', date: '2024-01-02', ticker: 'REAL', type: 'buy', quantity: 10, price: 100 },
        { id: 'sell', date: '2024-03-02', ticker: 'REAL', type: 'sell', quantity: 10, price: 100 },
      ],
    }
    show(start)
    await openTab('Activity')
    await userEvent.selectOptions(screen.getByLabelText('Activity'), 'sell')
    fill('Date', '2024-02-02')
    fill('Security', 'REAL')
    fill('Shares', '1')
    fill('Price per share', '50')
    await click('Record')

    expect(screen.getByRole('alert')).toHaveTextContent('would leave more shares sold than were held')
    expect(latest[0].transactions).toEqual(start.transactions)
    expect(latest[0].cash).toBe(start.cash)
  })

  it('rejects an oversold manual sale against hand-entered holdings without updating cash', async () => {
    const start = { ...empty, positions: [{ ticker: 'REAL', quantity: 10 }] }
    show(start)
    await openTab('Activity')
    await userEvent.selectOptions(screen.getByLabelText('Activity'), 'sell')
    fill('Date', '2024-01-02')
    fill('Security', 'REAL')
    fill('Shares', '11')
    fill('Price per share', '50')
    await click('Record')

    expect(screen.getByRole('alert')).toHaveTextContent('would leave more shares sold than were held')
    expect(latest[0].positions).toEqual(start.positions)
    expect(latest[0].transactions).toEqual([])
    expect(latest[0].cash).toBe(start.cash)
  })

  it('records a sell covered by a hand-entered holding and updates cash', async () => {
    const start = { ...empty, positions: [{ ticker: 'REAL', quantity: 10 }] }
    show(start)
    await openTab('Activity')
    await userEvent.selectOptions(screen.getByLabelText('Activity'), 'sell')
    fill('Date', '2024-01-02')
    fill('Security', 'REAL')
    fill('Shares', '1')
    fill('Price per share', '50')
    await click('Record')

    expect(screen.queryByRole('alert')).toBeNull()
    expect(latest[0].positions).toEqual([{ ticker: 'REAL', quantity: 9 }])
    expect(latest[0].transactions.at(-1)).toMatchObject({ ticker: 'REAL', type: 'sell', quantity: 1 })
    expect(latest[0].cash).toBe(start.cash + 50)
  })
})

describe('Tax report', () => {
  it('switches method and year and exports', async () => {
    show({
      ...held,
      transactions: [
        ...held.transactions,
        { id: 't2', date: '2025-06-02', ticker: 'REAL', type: 'sell', quantity: 1, price: 150 },
      ],
    })
    await openTab('Tax report')
    await userEvent.selectOptions(screen.getByLabelText('Cost basis method'), 'average')
    await userEvent.selectOptions(screen.getByLabelText('Tax year'), '2025')
    vi.stubGlobal('open', vi.fn(() => null))
    await click('Export PDF')
    expect(screen.getByRole('status')).toHaveTextContent('Printing is unavailable')
    vi.stubGlobal('open', vi.fn(() => ({ document: { write: vi.fn(), close: vi.fn() }, focus: vi.fn(), print: vi.fn() })))
    await click('Export PDF')
    expect(screen.getByRole('status')).toHaveTextContent('opened for PDF')
    vi.stubGlobal('URL', {})
    await click('Export CSV')
    expect(screen.getByRole('status')).toHaveTextContent('Export is unavailable')
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() })
    await click('Export CSV')
    expect(screen.getByRole('status')).toHaveTextContent('exported as CSV')
  })
})

describe('Performance', () => {
  it('shows not available with reasons, then figures once a price is known', async () => {
    const { unmount } = show({ ...held, benchmark: 'UNKNOWN' })
    await openTab('Performance')
    expect(screen.getAllByText(NOT_AVAILABLE).length).toBeGreaterThan(0)
    expect(screen.queryByText('Benchmark, assumed yearly return')).toBeNull()
    unmount()
    show({ ...held, prices: { REAL: { price: 120, currency: 'USD', asOf: '2026-01-01', source: 'Entered by you' } } })
    await openTab('Performance')
    expect(screen.getByText('Benchmark, assumed yearly return')).toBeInTheDocument()
    expect(screen.getByText('1,200.00 USD')).toBeInTheDocument()
  })

  it('says when there is no start date', async () => {
    show()
    await openTab('Performance')
    expect(screen.getByText(/^No start date to/)).toBeInTheDocument()
  })
})

describe('Net worth', () => {
  it('adds and removes items, rates and prices', async () => {
    show(held)
    await openTab('Net worth')
    expect(screen.getByText('Net worth (partial)')).toBeInTheDocument()
    await click('Add item')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a name')
    fill('Name', 'Loan')
    await userEvent.selectOptions(screen.getByLabelText('Kind'), 'liability')
    fill('Value', '500')
    fill('Item currency', 'eur')
    await click('Add item')
    fill('From currency', 'eur')
    fill('Rate in USD', '1.2')
    await click('Save rate')
    expect(screen.getByText('1 EUR = 1.2 USD')).toBeInTheDocument()
    fill('Current price', '110')
    fill('Price currency', 'usd')
    await click('Save price')
    // 1,000 cash + 10 x 110 - 500 x 1.2
    expect(screen.getByText('1,500.00 USD')).toBeInTheDocument()
    expect(screen.queryByText('Net worth (partial)')).toBeNull()
    expect(loadNetWorth().items).toHaveLength(1)

    await click('Remove Loan')
    expect(loadNetWorth().items).toEqual([])
    await click('Change currency')
    expect(loadNetWorth().rates).toEqual({ EUR: 1.2 })
    fill('Report currency', 'gbp')
    await click('Change currency')
    expect(loadNetWorth()).toMatchObject({ currency: 'GBP', rates: {} })
  })

  it('has no price form without holdings', async () => {
    show()
    await openTab('Net worth')
    expect(screen.queryByText('Holding prices')).toBeNull()
  })

  it('lets sample holdings receive and refresh a manual price', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const sample: Portfolio = {
      ...empty,
      positions: [{ ticker: 'ARCL', quantity: 20 }],
      transactions: [
        { id: 'buy', date: '2025-01-02', ticker: 'ARCL', type: 'buy', quantity: 10, price: 100 },
        { id: 'split', date: '2025-06-02', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
      ],
      prices: { ARCL: { price: 51, currency: 'USD', asOf: '2025-06-03', source: 'Entered by you' } },
    }
    const onChangePortfolio = vi.fn()
    const props = {
      portfolio: sample, portfolios: [sample], settings: DEFAULT_NET_WORTH,
      today: '2026-01-01', onChangeSettings: () => true, onChangePortfolio,
    }
    const { rerender } = render(<NetWorthPanel {...props} />)
    expect(screen.getByLabelText('Holding')).toHaveValue('ARCL')
    expect(screen.queryByRole('button', { name: 'Get live price' })).toBeNull()
    fill('Current price', '55')
    await click('Save price')
    const updated = onChangePortfolio.mock.calls[0][0] as Portfolio
    expect(updated.prices?.ARCL).toEqual({ price: 55, currency: 'USD', asOf: '2026-01-01', source: 'Entered by you' })
    rerender(<NetWorthPanel {...props} portfolio={updated} portfolios={[updated]} today="2026-01-02" />)
    fill('Current price', '56')
    await click('Save price')
    expect((onChangePortfolio.mock.calls[1][0] as Portfolio).prices?.ARCL).toMatchObject({
      price: 56, asOf: '2026-01-02',
    })
  })

  it('clears a pending entry when the selected holding disappears', () => {
    const props = {
      portfolio: held, portfolios: [held], settings: DEFAULT_NET_WORTH,
      today: '2026-01-01', onChangeSettings: () => true, onChangePortfolio: vi.fn(),
    }
    const { rerender } = render(<NetWorthPanel {...props} />)
    fill('Current price', '100')
    const changed = { ...held, positions: [{ ticker: 'VLGR', quantity: 1 }] }
    rerender(<NetWorthPanel {...props} portfolio={changed} portfolios={[changed]} />)
    expect(screen.getByLabelText('Holding')).toHaveValue('VLGR')
    expect(screen.getByLabelText('Current price')).toHaveValue(null)
    expect(screen.getByLabelText('Price currency')).toHaveValue('EUR')
    rerender(<NetWorthPanel {...props} />)
    fill('Current price', '200')
    const another = { ...held, positions: [{ ticker: 'OTHR', quantity: 1 }] }
    rerender(<NetWorthPanel {...props} portfolio={another} portfolios={[another]} />)
    expect(screen.getByLabelText('Holding')).toHaveValue('OTHR')
    expect(screen.getByLabelText('Current price')).toHaveValue(null)
    expect(screen.getByLabelText('Price currency')).toHaveValue('USD')
  })

  it('fills in a live price when a quote provider is configured', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({
      ok: true, json: async () => ({ price: 130, currency: 'USD', series: [130] }),
    }))
    show({ ...held, positions: [...held.positions, { ticker: 'OTHR', quantity: 1 }] })
    await openTab('Net worth')
    await userEvent.selectOptions(screen.getByLabelText('Holding'), 'OTHR')
    await click('Get live price')
    expect(await screen.findByRole('alert')).toHaveTextContent('No live price for OTHR')
    await click('Get live price')
    expect(await screen.findByDisplayValue('130')).toBeInTheDocument()
    await click('Save price')
    expect(latest[0].prices?.OTHR).toMatchObject({ price: 130, source: expect.stringContaining('Live quote') })
  })

  it('ignores a stale quote after switching holdings and editing the price', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    let resolveQuote!: (response: { ok: boolean; json: () => Promise<object> }) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { resolveQuote = resolve })))
    show({ ...held, positions: [...held.positions, { ticker: 'OTHR', quantity: 1 }] })
    await openTab('Net worth')
    await click('Get live price')
    await userEvent.selectOptions(screen.getByLabelText('Holding'), 'OTHR')
    fill('Current price', '42')
    fill('Price currency', 'EUR')
    await act(async () => resolveQuote({ ok: true, json: async () => ({ price: 130, currency: 'USD', series: [130] }) }))
    expect(screen.getByLabelText('Holding')).toHaveValue('OTHR')
    expect(screen.getByLabelText('Current price')).toHaveValue(42)
    expect(screen.getByLabelText('Price currency')).toHaveValue('EUR')
    await click('Save price')
    expect(latest[0].prices?.OTHR).toMatchObject({ price: 42, currency: 'EUR', source: 'Entered by you' })
  })

  it('ignores older quote failures and responses after newer lookups or a save', async () => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const pending: Array<(response: { ok: boolean; json: () => Promise<object> }) => void> = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { pending.push(resolve) })))
    show(held)
    await openTab('Net worth')
    await click('Get live price')
    await click('Get live price')
    await act(async () => pending[1]({ ok: true, json: async () => ({ price: 140, currency: 'USD', series: [140] }) }))
    await act(async () => pending[0]({ ok: false, json: async () => ({}) }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Current price')).toHaveValue(140)

    await click('Get live price')
    await click('Save price')
    await act(async () => pending[2]({ ok: true, json: async () => ({ price: 150, currency: 'USD', series: [150] }) }))
    expect(screen.getByLabelText('Current price')).toHaveValue(null)
    expect(latest[0].prices?.REAL).toMatchObject({ price: 140 })
  })

  it.each(['Current price', 'Price currency'])('ignores a stale quote after editing %s', async (field) => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    let resolveQuote!: (response: { ok: boolean; json: () => Promise<object> }) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { resolveQuote = resolve })))
    show(held)
    await openTab('Net worth')
    await click('Get live price')
    fill(field, field === 'Current price' ? '42' : 'EUR')
    await act(async () => resolveQuote({ ok: true, json: async () => ({ price: 130, currency: 'USD', series: [130] }) }))
    expect(screen.getByLabelText(field)).toHaveValue(field === 'Current price' ? 42 : 'EUR')
  })

  it.each([true, false])('ignores a pending quote after switching accounts (success: %s)', async (ok) => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    const pending: Array<(response: { ok: boolean; json: () => Promise<object> }) => void> = []
    vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { pending.push(resolve) })))
    const other = { ...held, id: 'p2', name: 'Other' }
    const props = {
      portfolio: held,
      portfolios: [held, other],
      settings: DEFAULT_NET_WORTH,
      today: '2026-01-01',
      onChangeSettings: () => true,
      onChangePortfolio: vi.fn(),
    }
    const { rerender } = render(<NetWorthPanel {...props} />)
    await click('Get live price')
    rerender(<NetWorthPanel {...props} portfolio={other} />)
    await act(async () => pending[0]({ ok, json: async () => ({ price: 130, currency: 'USD', series: [130] }) }))
    expect(screen.getByLabelText('Current price')).toHaveValue(null)
    expect(screen.queryByRole('alert')).toBeNull()

    await click('Get live price')
    await act(async () => pending[1]({ ok: true, json: async () => ({ price: 140, currency: 'USD', series: [140] }) }))
    expect(screen.getByLabelText('Current price')).toHaveValue(140)
  })
})

describe('Live price observation date', () => {
  it.each([
    [{ asOf: '2025-12-31' }, '2025-12-31'],
    [{}, ''],
  ])('saves the provider date rather than today: %j', async (extra, asOf) => {
    vi.stubEnv('VITE_QUOTE_API_URL', 'https://api.example/quote/')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ price: 130, currency: 'USD', series: [130], ...extra }),
    }))
    show(held)
    await openTab('Net worth')
    await click('Get live price')
    await screen.findByDisplayValue('130')
    await click('Save price')
    expect(latest[0].prices?.REAL.asOf).toBe(asOf)
  })
})

describe('Live price without a currency', () => {
  it('asks for the currency instead of assuming dollars', async () => {
    vi.stubEnv('VITE_MARKET_PROVIDER', 'finnhub')
    vi.stubEnv('VITE_MARKET_API_KEY', 'k')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ c: 380, pc: 379 }) }))
    show(held)
    await openTab('Net worth')
    await click('Get live price')
    expect(await screen.findByRole('alert')).toHaveTextContent('finnhub does not say which currency')
    expect(screen.getByLabelText('Price currency')).toHaveValue('')
    await click('Save price')
    expect(latest[0].prices).toBeUndefined()
  })
})

describe('Planning', () => {
  it('previews a trade without recording it and lists expected dividends', async () => {
    show({ ...held, cash: 100000, positions: [{ ticker: 'AQFL', quantity: 10 }, { ticker: 'ARCL', quantity: 10 }] })
    await openTab('Planning')
    expect(screen.queryByText(/No dividend data/)).toBeNull()
    fill('Trade ticker', 'NOPE')
    fill('Trade shares', '5')
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fill('Trade ticker', 'ARCL')
    expect(screen.getByRole('table', { name: 'Trade preview' })).toHaveTextContent('Annualised volatility')
    await userEvent.selectOptions(screen.getByLabelText('Side'), 'sell')
    expect(latest[0].transactions).toHaveLength(1)
  })

  it('has no gaps to report for a sample-only account', async () => {
    show()
    await openTab('Planning')
    expect(screen.queryByText(/No dividend data/)).toBeNull()
  })

  it('reports unsupported holdings separately in the dividend calendar', async () => {
    show({
      ...held,
      positions: [
        { ticker: 'REAL', quantity: 10 },
        { ticker: 'ARCL', quantity: 10 },
      ],
    })
    await openTab('Planning')
    expect(screen.getByText(/No dividend data for: REAL/)).toBeInTheDocument()
  })

  it('withholds dividend estimates and explains action-affected holdings', async () => {
    show({
      ...held,
      positions: [{ ticker: 'ARCL', quantity: 20 }],
      transactions: [
        { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy', quantity: 10, price: 100 },
        { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split', quantity: 0, price: 0, ratio: 2 },
      ],
    })
    await openTab('Planning')
    expect(screen.getByText(/Dividend estimates are unavailable for holdings affected by corporate actions: ARCL/))
      .toBeInTheDocument()
    expect(within(screen.getByRole('table', { name: 'Expected dividends' })).queryByText('ARCL')).toBeNull()
  })
})
