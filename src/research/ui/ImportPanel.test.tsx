import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { previewImport } from '../csvImport'
import { ImportPanel } from './ImportPanel'
import type { Portfolio, Transaction } from '../types'

vi.mock('../csvImport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../csvImport')>()
  return { ...actual, previewImport: vi.fn(actual.previewImport) }
})

const fill: Transaction = {
  id: 'existing',
  date: '2024-01-02',
  ticker: 'REAL',
  type: 'buy',
  quantity: 10,
  price: 100,
}

function account(transaction: Transaction): Portfolio {
  return {
    id: transaction.currency === 'EUR' ? 'duplicate-opt-in-eur' : 'duplicate-opt-in-usd',
    name: 'Broker',
    cash: 1000,
    benchmark: 'balanced-60-40',
    positions: [{ ticker: 'REAL', quantity: 10 }],
    transactions: [transaction],
    currency: 'USD',
  }
}

async function upload(contents: string) {
  const file = new File([contents], 'trades.csv', { type: 'text/csv' })
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents) })
  await userEvent.upload(screen.getByLabelText('CSV file'), file)
  await screen.findByText(/0 new, 1 already recorded/)
}

function deferredFile(name: string) {
  let resolve!: (value: string) => void
  let reject!: (reason: Error) => void
  const contents = new Promise<string>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  const file = new File(['pending'], name, { type: 'text/csv' })
  Object.defineProperty(file, 'text', { value: () => contents })
  return { file, resolve, reject }
}

describe('ImportPanel duplicate opt-in', () => {
  it('skips a single matching fill by default and imports it only when explicitly selected', async () => {
    const onImport = vi.fn()
    render(<ImportPanel portfolio={account(fill)} onImport={onImport} />)
    await upload('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,REAL,10,100')

    const include = screen.getByLabelText(/Include rows matching recorded transactions/)
    const button = screen.getByRole('button', { name: 'Import 0 transactions' })
    expect(include).not.toBeChecked()
    expect(button).toBeDisabled()
    expect(screen.getByRole('table', { name: 'Import preview' })).toHaveTextContent('skipped')

    await userEvent.click(include)
    expect(screen.getByRole('table', { name: 'Import preview' })).toHaveTextContent('included')
    expect(screen.getByText('1 transaction selected for import.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import 1 transaction' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Import 1 transaction' }))

    const imported = onImport.mock.calls[0][0] as Portfolio
    expect(imported.transactions).toHaveLength(2)
    expect(imported.transactions[1]).toMatchObject({ ticker: 'REAL', quantity: 10, price: 100 })
    expect(imported.transactions[1].id).not.toBe(fill.id)
    expect(imported.positions).toEqual([{ ticker: 'REAL', quantity: 20 }])
    expect(onImport.mock.calls[0][1]).toBe('1 transaction imported into Broker.')
    expect(include).not.toBeChecked()
  })

  describe('ImportPanel preview memoization', () => {
    it('does not reparse when changing the new account name or cash option', async () => {
      const onImport = vi.fn()
      render(<ImportPanel portfolio={account(fill)} onImport={onImport} />)
      await upload('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,REAL,10,100')
      fireEvent.change(screen.getByLabelText('Import into'), { target: { value: 'new' } })
      const calls = vi.mocked(previewImport).mock.calls.length

      fireEvent.change(screen.getByLabelText('Account name'), { target: { value: 'New broker' } })
      fireEvent.click(screen.getByLabelText(/update the account’s cash balance/))
      expect(previewImport).toHaveBeenCalledTimes(calls)
      fireEvent.click(screen.getByRole('button', { name: 'Import 1 transaction' }))
      expect(onImport.mock.calls[0][0]).toMatchObject({ name: 'New broker', cash: -1000 })
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)
    })

    it('recomputes for mapping, duplicate selection, target, currency, portfolio and file changes', async () => {
      const portfolio = account(fill)
      const { rerender } = render(<ImportPanel portfolio={portfolio} onImport={vi.fn()} />)
      await upload('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,REAL,10,100')

      let calls = vi.mocked(previewImport).mock.calls.length
      fireEvent.change(screen.getByLabelText('Decimal separator'), { target: { value: ',' } })
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)

      calls = vi.mocked(previewImport).mock.calls.length
      fireEvent.click(screen.getByLabelText(/Include rows matching recorded transactions/))
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)
      expect(screen.getByText('1 transaction selected for import.')).toBeInTheDocument()

      calls = vi.mocked(previewImport).mock.calls.length
      rerender(<ImportPanel portfolio={{ ...portfolio, transactions: [], positions: [] }} onImport={vi.fn()} />)
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)
      expect(screen.getByText(/1 new, 0 already recorded/)).toBeInTheDocument()

      calls = vi.mocked(previewImport).mock.calls.length
      fireEvent.change(screen.getByLabelText('Import into'), { target: { value: 'new' } })
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)
      calls = vi.mocked(previewImport).mock.calls.length
      fireEvent.change(screen.getByLabelText('Account currency'), { target: { value: 'EUR' } })
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)

      calls = vi.mocked(previewImport).mock.calls.length
      const contents = 'Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,OTHER,1,1'
      const file = new File([contents], 'other.csv', { type: 'text/csv' })
      Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents) })
      await userEvent.upload(screen.getByLabelText('CSV file'), file)
      expect(await screen.findByRole('table', { name: 'Import preview' })).toHaveTextContent('OTHER')
      expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)
    })

    it('revalidates dates after the local calendar day changes on a later render', async () => {
      vi.setSystemTime(new Date(2024, 0, 1, 23, 59))
      try {
        const portfolio = account(fill)
        const onImport = vi.fn()
        const { rerender } = render(<ImportPanel portfolio={portfolio} onImport={onImport} />)
        const contents = 'Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,OTHER,1,1'
        const file = new File([contents], 'trades.csv', { type: 'text/csv' })
        Object.defineProperty(file, 'text', { value: () => Promise.resolve(contents) })
        await userEvent.upload(screen.getByLabelText('CSV file'), file)
        expect(await screen.findByText(/is in the future/)).toBeInTheDocument()

        const calls = vi.mocked(previewImport).mock.calls.length
        vi.setSystemTime(new Date(2024, 0, 2, 0, 1))
        rerender(<ImportPanel portfolio={portfolio} onImport={onImport} />)
        expect(vi.mocked(previewImport).mock.calls.length).toBeGreaterThan(calls)
        expect(screen.queryByText(/is in the future/)).not.toBeInTheDocument()
        expect(screen.getByText(/1 new, 0 already recorded/)).toBeInTheDocument()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('updates cash and preview warnings when an unrated duplicate is included', async () => {
    const foreign = { ...fill, currency: 'EUR' }
    render(<ImportPanel portfolio={account(foreign)} onImport={vi.fn()} />)
    await upload('Date,Type,Ticker,Quantity,Price,Currency\n2024-01-02,Buy,REAL,10,100,EUR')
    await userEvent.click(screen.getByLabelText(/update the account’s cash balance/))
    expect(screen.queryByRole('alert')).toBeNull()

    await userEvent.click(screen.getByLabelText(/Include rows matching recorded transactions/))
    expect(screen.getByRole('alert')).toHaveTextContent('1 transaction without an exchange rate')
    expect(screen.getByText(/1 transactions are not in USD/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import 1 transaction' })).toBeDisabled()

    await userEvent.click(screen.getByLabelText(/Include rows matching recorded transactions/))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(screen.getByRole('table', { name: 'Import preview' })).getByText(/skipped/)).toBeInTheDocument()
  })

  it('clears duplicate opt-in when changing portfolios', async () => {
    const portfolio = account(fill)
    const { rerender } = render(<ImportPanel portfolio={portfolio} onImport={vi.fn()} />)
    await upload('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,REAL,10,100')
    await userEvent.click(screen.getByLabelText(/Include rows matching recorded transactions/))
    rerender(<ImportPanel portfolio={{ ...portfolio, id: 'another-account' }} onImport={vi.fn()} />)
    expect(screen.getByLabelText(/Include rows matching recorded transactions/)).not.toBeChecked()
    rerender(<ImportPanel portfolio={portfolio} onImport={vi.fn()} />)
    expect(screen.getByLabelText(/Include rows matching recorded transactions/)).not.toBeChecked()
  })

  it('ignores stale file reads after a newer selection or clear', async () => {
    render(<ImportPanel portfolio={account(fill)} onImport={vi.fn()} />)
    const input = screen.getByLabelText('CSV file')
    const first = deferredFile('first.csv')
    const second = deferredFile('second.csv')
    fireEvent.change(input, { target: { files: [first.file] } })
    fireEvent.change(input, { target: { files: [second.file] } })
    await act(async () => second.resolve('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,NEW,1,1'))
    expect(screen.getByRole('table', { name: 'Import preview' })).toHaveTextContent('NEW')
    await act(async () => first.resolve('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,OLD,1,1'))
    expect(screen.getByRole('table', { name: 'Import preview' })).toHaveTextContent('NEW')
    expect(screen.queryByText('OLD')).not.toBeInTheDocument()

    const third = deferredFile('third.csv')
    fireEvent.change(input, { target: { files: [third.file] } })
    fireEvent.change(input, { target: { files: [] } })
    await act(async () => third.resolve('Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,OLD,1,1'))
    expect(screen.queryByRole('table', { name: 'Import preview' })).not.toBeInTheDocument()
  })

  it('reports the latest read failure but ignores stale failures', async () => {
    render(<ImportPanel portfolio={account(fill)} onImport={vi.fn()} />)
    const input = screen.getByLabelText('CSV file')
    const stale = deferredFile('stale.csv')
    const latest = deferredFile('latest.csv')
    fireEvent.change(input, { target: { files: [stale.file] } })
    fireEvent.change(input, { target: { files: [latest.file] } })
    await act(async () => stale.reject(new Error('stale')))
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => latest.reject(new Error('latest')))
    expect(screen.getByRole('alert')).toHaveTextContent('The file could not be read.')
  })
})
