import { useState } from 'react'
import { newId } from '../../lib/ids'
import { normalizeSymbol } from '../../lib/market'
import { applyImport, oversoldTickers, unknownCashEffects } from '../csvImport'
import { formatNumber } from '../format'
import { isCorporateAction, TRANSACTION_LABELS, validateTransaction } from '../ledger'
import { InputField, SelectField } from './fields'
import { DataTable, Disclaimer, Panel } from './primitives'
import type { Portfolio, Transaction, TransactionType } from '../types'

const EMPTY = {
  ticker: '',
  quantity: '',
  price: '',
  fee: '',
  currency: '',
  fxRate: '',
  ratio: '',
  newTicker: '',
  costShare: '',
}

interface Props {
  portfolio: Portfolio
  today: string
  onRecord: (portfolio: Portfolio, message: string) => void
}

function optional(value: string): number | undefined {
  return value.trim() === '' ? undefined : Number(value)
}

/** What a corporate action did, in words, for the history table. */
function describe({ type, ratio, newTicker, costShare }: Transaction): string {
  const shares = `${ratio} new per share held`
  switch (type) {
    case 'split':
      return shares
    case 'ticker-change':
      return `Now ${newTicker}`
    case 'merger':
      return `Into ${newTicker}, ${shares}`
    case 'spin-off':
      return `${newTicker}, ${shares}, ${formatNumber(Number(costShare) * 100)}% of cost`
    default:
      return ''
  }
}

/** Manual entry of any transaction, including corporate actions, plus the history. */
export function ActivityPanel({ portfolio, today, onRecord }: Props) {
  const [type, setType] = useState<TransactionType>('split')
  const [date, setDate] = useState(today)
  const [form, setForm] = useState(EMPTY)
  const [moveCash, setMoveCash] = useState(true)
  const [error, setError] = useState('')
  const update = (key: keyof typeof EMPTY) => (value: string) => setForm((current) => ({ ...current, [key]: value }))

  const corporate = isCorporateAction(type)
  const cashOnly = type === 'deposit' || type === 'withdrawal'
  const trade = type === 'buy' || type === 'sell'

  function record() {
    const costShare = optional(form.costShare)
    const transaction: Transaction = {
      id: `txn-${newId()}`,
      date,
      ticker: cashOnly ? '' : normalizeSymbol(form.ticker),
      type,
      quantity: trade ? Number(form.quantity) : corporate ? 0 : 1,
      price: corporate ? 0 : (optional(form.price) ?? Number.NaN),
      ...(corporate
        ? {
            ratio: type === 'ticker-change' ? undefined : optional(form.ratio),
            newTicker: type === 'split' ? undefined : normalizeSymbol(form.newTicker),
            costShare: type === 'spin-off' && costShare !== undefined ? costShare / 100 : undefined,
          }
        : {
            fee: optional(form.fee),
            currency: form.currency.trim().toUpperCase() || undefined,
            fxRate: optional(form.fxRate),
          }),
    }
    const invalid =
      validateTransaction(transaction) ??
      (date > today ? 'Future-dated activity cannot be recorded yet.' : null)
    const oversold = invalid === null ? oversoldTickers(portfolio, [transaction]) : null
    const problem =
      invalid ??
      (oversold?.has(transaction.ticker) || oversold?.has(transaction.newTicker ?? '')
        ? `${transaction.ticker} activity would leave more shares sold than were held. Add the earlier purchases or opening position first. Short sales are not supported.`
        : null) ??
      (moveCash && unknownCashEffects(portfolio, [transaction]) > 0
        ? 'Enter the exchange rate to the account currency, or untick the cash option.'
        : null)
    setError(problem ?? '')
    if (problem !== null) return
    onRecord(applyImport(portfolio, [transaction], moveCash), `${TRANSACTION_LABELS[type]} recorded.`)
    setForm(EMPTY)
  }

  return (
    <>
      <Panel title="Record activity" subtitle="Splits, mergers, ticker changes and spin-offs adjust shares and cost basis">
        <div className="filters">
          <SelectField
            label="Activity"
            value={type}
            onChange={setType}
            options={(Object.keys(TRANSACTION_LABELS) as TransactionType[]).map((value) => ({
              value,
              label: TRANSACTION_LABELS[value],
            }))}
          />
          <InputField label="Date" type="date" value={date} onChange={setDate} />
          {cashOnly ? null : <InputField label="Security" value={form.ticker} onChange={update('ticker')} />}
          {trade ? (
            <InputField label="Shares" type="number" value={form.quantity} onChange={update('quantity')} />
          ) : null}
          {corporate ? null : (
            <>
              <InputField
                label={trade ? 'Price per share' : 'Total amount'}
                type="number"
                value={form.price}
                onChange={update('price')}
              />
              <InputField
                label={type === 'dividend' ? 'Tax withheld' : 'Fee'}
                type="number"
                value={form.fee}
                onChange={update('fee')}
              />
              <InputField
                label="Transaction currency"
                value={form.currency}
                placeholder="Leave empty if not foreign"
                onChange={update('currency')}
              />
              <InputField
                label="Exchange rate to account currency"
                type="number"
                value={form.fxRate}
                placeholder="Foreign currencies only"
                onChange={update('fxRate')}
              />
            </>
          )}
          {corporate && type !== 'ticker-change' ? (
            <InputField label="New shares per share held" type="number" value={form.ratio} onChange={update('ratio')} />
          ) : null}
          {corporate && type !== 'split' ? (
            <InputField label="New security" value={form.newTicker} onChange={update('newTicker')} />
          ) : null}
          {type === 'spin-off' ? (
            <InputField label="Cost basis moved (%)" type="number" value={form.costShare} onChange={update('costShare')} />
          ) : null}
        </div>
        <div className="filters__row">
          {corporate ? null : (
            <label className="checkbox">
              <input type="checkbox" checked={moveCash} onChange={(event) => setMoveCash(event.target.checked)} />
              Update the cash balance
            </label>
          )}
          <button type="button" className="btn btn--sm" onClick={record}>
            Record
          </button>
        </div>
        {error === '' ? null : (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <Disclaimer>
          Use the exact ratio and cost allocation your broker or the company published. Record a merger paid entirely in
          cash as a sale. Sample prices are not adjusted for actions you record.
        </Disclaimer>
      </Panel>
      <Panel title="Account history">
        <DataTable
          caption="Account history"
          columns={['Date', 'Activity', 'Security', 'Shares', 'Price', 'Fee or tax', 'Currency', 'Details']}
          rows={[...portfolio.transactions]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map((transaction) => {
              const action = isCorporateAction(transaction.type)
              return {
                key: transaction.id,
                cells: [
                  transaction.date,
                  TRANSACTION_LABELS[transaction.type],
                  transaction.ticker,
                  action ? '' : formatNumber(transaction.quantity, 4),
                  action ? '' : formatNumber(transaction.price),
                  transaction.fee === undefined ? '' : formatNumber(transaction.fee),
                  transaction.currency ?? '',
                  describe(transaction),
                ],
              }
            })}
        />
      </Panel>
    </>
  )
}
