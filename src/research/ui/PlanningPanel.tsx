import { useState } from 'react'
import { formatCurrency, formatNumber, formatPercent } from '../format'
import { actionAffectedTickers } from '../ledger'
import { incomeCalendar, previewTrade } from '../planning'
import { getCompany } from '../universe'
import { InputField, SelectField } from './fields'
import { DataTable, Disclaimer, Panel } from './primitives'
import type { Portfolio } from '../types'

const MEASURES = [
  ['Portfolio value', 'totalValue', formatNumber],
  ['Cash', 'cash', formatNumber],
  ['Weight of this position', 'positionWeight', formatPercent],
  ['Largest position', 'largestPosition', formatPercent],
  ['Annualised volatility', 'volatility', formatPercent],
  ['Beta', 'beta', formatNumber],
  ['Estimated annual dividends', 'annualIncome', formatNumber],
] as const

/** Forward-looking tools: a hypothetical trade and the dividend calendar. */
export function PlanningPanel({ portfolio, today }: { portfolio: Portfolio; today: string }) {
  const [trade, setTrade] = useState({ ticker: '', side: 'buy' as 'buy' | 'sell', quantity: '' })
  const actionAffected = actionAffectedTickers(portfolio)
  const actionAffectedHoldings = portfolio.positions
    .map((position) => position.ticker)
    .filter((ticker) => actionAffected.has(ticker))
  const uncovered = portfolio.positions.map((position) => position.ticker).filter((ticker) => !getCompany(ticker))
  const preview =
    trade.ticker.trim() === '' || trade.quantity === ''
      ? null
      : previewTrade(portfolio, { ...trade, ticker: trade.ticker.trim(), quantity: Number(trade.quantity) })

  return (
    <>
      <Panel title="What-if trade" subtitle="Preview a trade in a sample security. Nothing is recorded.">
        <div className="filters__row">
          <SelectField
            label="Side"
            value={trade.side}
            onChange={(side) => setTrade({ ...trade, side })}
            options={[
              { value: 'buy', label: 'Buy' },
              { value: 'sell', label: 'Sell' },
            ]}
          />
          <InputField label="Trade ticker" value={trade.ticker} onChange={(ticker) => setTrade({ ...trade, ticker })} />
          <InputField
            label="Trade shares"
            type="number"
            value={trade.quantity}
            onChange={(quantity) => setTrade({ ...trade, quantity })}
          />
        </div>
        {preview === null ? null : 'error' in preview ? (
          <p className="form-error" role="alert">
            {preview.error}
          </p>
        ) : (
          <DataTable
            caption="Trade preview"
            columns={['Measure', 'Before', 'After']}
            rows={MEASURES.map(([label, key, format]) => ({
              key,
              cells: [label, format(preview.before[key]), format(preview.after[key])],
            }))}
          />
        )}
      </Panel>
      <Panel title="Expected dividends" subtitle="Next 12 months, by estimated ex-dividend date">
        <DataTable
          caption="Expected dividends"
          columns={['Ex-dividend date', 'Security', 'Estimated amount']}
          rows={incomeCalendar(portfolio.positions, today, actionAffected).map((event) => ({
            key: event.key,
            cells: [event.date, event.ticker, formatCurrency(event.amount, event.currency)],
          }))}
        />
        {uncovered.length === 0 ? null : (
          <p className="empty">No dividend data for: {uncovered.join(', ')}. They are left out of the calendar.</p>
        )}
        {actionAffectedHoldings.length === 0 ? null : (
          <p className="empty">
            Dividend estimates are unavailable for holdings affected by corporate actions: {actionAffectedHoldings.join(', ')}.
            Their share counts may not match the sample dividend data.
          </p>
        )}
        <Disclaimer>
          Estimates repeat the last known synthetic dividend and schedule. They are not declared payments.
        </Disclaimer>
      </Panel>
    </>
  )
}
