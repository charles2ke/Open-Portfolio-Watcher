import { useLayoutEffect, useRef, useState } from 'react'
import { newId } from '../../lib/ids'
import { fetchLiveQuote } from '../../lib/market'
import { resolveQuoteSource } from '../../lib/quoteProviders'
import { formatCurrency, formatNumber, NOT_AVAILABLE } from '../format'
import { baseCurrency } from '../ledger'
import { computeNetWorth } from '../netWorth'
import { getCompany } from '../universe'
import { InputField, SelectField } from './fields'
import { DataTable, MetricGrid, MissingData, Panel } from './primitives'
import type { NetWorthItem, NetWorthSettings } from '../netWorth'
import type { Portfolio } from '../types'

const BY_HAND = 'Entered by you'
const KIND_LABELS = { holding: 'Holding', cash: 'Cash', asset: 'Asset', liability: 'Liability' }

interface Props {
  portfolio: Portfolio
  portfolios: Portfolio[]
  settings: NetWorthSettings
  today: string
  onChangeSettings: (settings: NetWorthSettings) => boolean
  onChangePortfolio: (portfolio: Portfolio) => void
}

const code = (value: string) => value.trim().toUpperCase()
const isCurrency = (value: string) => /^[A-Z]{3}$/.test(value)

/** Every account plus assets, liabilities, exchange rates and manual prices. */
export function NetWorthPanel({ portfolio, portfolios, settings, today, onChangeSettings, onChangePortfolio }: Props) {
  const [item, setItem] = useState({
    name: '',
    kind: 'asset' as NetWorthItem['kind'],
    value: '',
    currency: settings.currency,
  })
  const [rate, setRate] = useState({ currency: '', value: '' })
  const [reportIn, setReportIn] = useState(settings.currency)
  const holdings = portfolio.positions.map((position) => position.ticker)
  const firstHolding = holdings[0] ?? ''
  const [enteredPrice, setPrice] = useState({
    ticker: firstHolding,
    value: '',
    currency: getCompany(firstHolding)?.security.currency ?? baseCurrency(portfolio),
    source: BY_HAND,
    /** The provider's observation date of a live quote; empty when it reports none. */
    quotedOn: '',
  })
  const [error, setError] = useState('')
  const priceRequest = useRef(0)
  const live = resolveQuoteSource(import.meta.env as Record<string, string | undefined>)
  const worth = computeNetWorth(portfolios, settings)
  const ticker = holdings.includes(enteredPrice.ticker) ? enteredPrice.ticker : firstHolding
  const price = ticker === enteredPrice.ticker ? enteredPrice : {
    ticker, value: '', currency: getCompany(ticker)?.security.currency ?? baseCurrency(portfolio),
    source: BY_HAND, quotedOn: '',
  }

  useLayoutEffect(() => () => { priceRequest.current += 1 }, [portfolio.id])
  useLayoutEffect(() => () => { priceRequest.current += 1 }, [ticker])

  /** Shows the message, or clears it and applies the change. */
  function attempt(valid: boolean, message: string, change: () => void) {
    setError(valid ? '' : message)
    if (valid) change()
  }

  function applySettings(next: NetWorthSettings): boolean {
    const saved = onChangeSettings(next)
    setError(
      saved
        ? ''
        : 'Your net-worth settings could not be saved: this browser’s storage is full or blocked. The change was not applied.',
    )
    return saved
  }

  function addItem() {
    const currency = code(item.currency)
    const value = Number(item.value)
    attempt(
      item.name.trim() !== '' && value > 0 && isCurrency(currency),
      'Enter a name, a value greater than 0 and a three-letter currency code.',
      () => {
        if (
          applySettings({
            ...settings,
            items: [...settings.items, { id: newId(), name: item.name.trim(), kind: item.kind, value, currency }],
          })
        ) {
          setItem({ ...item, name: '', value: '' })
        }
      },
    )
  }

  function saveRate() {
    const currency = code(rate.currency)
    const value = Number(rate.value)
    attempt(
      isCurrency(currency) && currency !== settings.currency && value > 0,
      'Enter another three-letter currency code and a rate greater than 0.',
      () => {
        if (applySettings({ ...settings, rates: { ...settings.rates, [currency]: value } })) {
          setRate({ currency: '', value: '' })
        }
      },
    )
  }

  function changeReportCurrency() {
    const currency = code(reportIn)
    attempt(isCurrency(currency), 'Enter a three-letter currency code.', () => {
      // Saved rates are quoted in the old currency, so they no longer apply.
      if (currency !== settings.currency) applySettings({ ...settings, currency, rates: {} })
    })
  }

  function savePrice() {
    priceRequest.current += 1
    const currency = code(price.currency)
    const value = Number(price.value)
    attempt(
      ticker !== '' && value > 0 && isCurrency(currency),
      'Select a holding and enter a price greater than 0 and a three-letter currency code.',
      () => {
        onChangePortfolio({
          ...portfolio,
          prices: {
            ...portfolio.prices,
            [ticker]: {
              price: value,
              currency,
              asOf: price.source === BY_HAND ? today : price.quotedOn,
              source: price.source,
            },
          },
        })
        setPrice({ ...price, value: '', source: BY_HAND })
      },
    )
  }

  async function loadLivePrice(provider: string) {
    const request = ++priceRequest.current
    const quote = await fetchLiveQuote(ticker)
    if (request !== priceRequest.current) return
    if (!quote) setError(`No live price for ${ticker} is available.`)
    else if (quote.currencyAssumed) {
      setError(
        `${provider} does not say which currency this price is in. Enter it, and check the unit: London shares, for example, are often quoted in pence.`,
      )
    } else setError('')
    if (quote) {
      setPrice({
        quotedOn: quote.asOf ?? '',
        ticker,
        value: String(quote.price),
        currency: quote.currencyAssumed ? '' : quote.currency,
        source: `Live quote (${provider})`,
      })
    }
  }

  return (
    <>
      <Panel title="Net worth" subtitle="All accounts, other assets and liabilities">
        <MetricGrid
          items={[
            {
              label: worth.missing.length > 0 ? 'Net worth (partial)' : 'Net worth',
              value: formatCurrency(worth.total, settings.currency),
            },
            { label: 'Assets', value: formatCurrency(worth.assets, settings.currency) },
            { label: 'Liabilities', value: formatCurrency(worth.liabilities, settings.currency) },
          ]}
        />
        <MissingData items={worth.missing} />
        {error === '' ? null : (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <DataTable
          caption="Net worth breakdown"
          columns={['Account', 'Item', 'Kind', 'Value', `In ${settings.currency}`, 'Source']}
          rows={worth.lines.map((line) => ({
            key: line.key,
            cells: [
              line.account,
              line.name,
              KIND_LABELS[line.kind],
              line.value === null ? NOT_AVAILABLE : formatCurrency(line.value, line.currency),
              line.converted === null ? NOT_AVAILABLE : formatNumber(line.converted),
              line.source,
            ],
          }))}
        />
      </Panel>

      <Panel title="Other assets and liabilities" subtitle="Property, savings, pensions, loans and anything not listed">
        <ul className="inline-list">
          {settings.items.map((entry) => (
            <li key={entry.id}>
              {entry.name} ({KIND_LABELS[entry.kind]}, {formatCurrency(entry.value, entry.currency)}){' '}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                aria-label={`Remove ${entry.name}`}
                onClick={() =>
                  applySettings({ ...settings, items: settings.items.filter((other) => other.id !== entry.id) })
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        <div className="filters__row">
          <InputField label="Name" value={item.name} onChange={(name) => setItem({ ...item, name })} />
          <SelectField
            label="Kind"
            value={item.kind}
            onChange={(kind) => setItem({ ...item, kind })}
            options={[
              { value: 'asset', label: 'Asset' },
              { value: 'liability', label: 'Liability' },
            ]}
          />
          <InputField label="Value" type="number" value={item.value} onChange={(value) => setItem({ ...item, value })} />
          <InputField
            label="Item currency"
            value={item.currency}
            onChange={(currency) => setItem({ ...item, currency })}
          />
          <button type="button" className="btn btn--sm" onClick={addItem}>
            Add item
          </button>
        </div>
      </Panel>

      <Panel title="Exchange rates" subtitle="Current rates, entered by you. Changing the report currency clears them.">
        <p>
          {Object.entries(settings.rates)
            .map(([currency, value]) => `1 ${currency} = ${value} ${settings.currency}`)
            .join(' · ')}
        </p>
        <div className="filters__row">
          <InputField
            label="From currency"
            value={rate.currency}
            onChange={(currency) => setRate({ ...rate, currency })}
          />
          <InputField
            label={`Rate in ${settings.currency}`}
            type="number"
            value={rate.value}
            onChange={(value) => setRate({ ...rate, value })}
          />
          <button type="button" className="btn btn--sm" onClick={saveRate}>
            Save rate
          </button>
          <InputField label="Report currency" value={reportIn} onChange={setReportIn} />
          <button type="button" className="btn btn--ghost btn--sm" onClick={changeReportCurrency}>
            Change currency
          </button>
        </div>
      </Panel>

      {holdings.length === 0 ? null : (
        <Panel title="Holding prices" subtitle={`Enter current prices for ${portfolio.name}; these override sample prices`}>
          <div className="filters__row">
            <SelectField
              label="Holding"
              value={ticker}
              onChange={(ticker) => {
                priceRequest.current += 1
                setPrice({
                  ...price, ticker, value: '', source: BY_HAND,
                  currency: getCompany(ticker)?.security.currency ?? baseCurrency(portfolio),
                })
              }}
              options={holdings.map((entry) => ({ value: entry, label: entry }))}
            />
            <InputField
              label="Current price"
              type="number"
              value={price.value}
              onChange={(value) => {
                priceRequest.current += 1
                setPrice({ ...price, value, source: BY_HAND })
              }}
            />
            <InputField
              label="Price currency"
              value={price.currency}
              onChange={(currency) => {
                priceRequest.current += 1
                setPrice({ ...price, currency })
              }}
            />
            {live === null || getCompany(ticker) !== undefined ? null : (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => void loadLivePrice(live.provider)}>
                Get live price
              </button>
            )}
            <button type="button" className="btn btn--sm" onClick={savePrice}>
              Save price
            </button>
          </div>
        </Panel>
      )}
    </>
  )
}
