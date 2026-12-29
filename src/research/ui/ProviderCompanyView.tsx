import { useEffect, useState } from 'react'
import { formatCompact, formatNumber, formatPercent, NOT_AVAILABLE } from '../format'
import { loadProviderCompany } from '../fundamentalsProviders'
import { DataTable, Disclaimer, MetricGrid, MissingData, Panel, Tabs } from './primitives'
import type { FundamentalsSource, ProviderCompany, ProviderMetric } from '../fundamentalsProviders'

const TABS = [
  { id: 'financials', label: 'Financials' },
  { id: 'valuation', label: 'Valuation' },
  { id: 'dividends', label: 'Dividends' },
]

function display({ unit, data }: ProviderMetric): string {
  const { value, provenance } = data
  if (value === null) return NOT_AVAILABLE
  if (typeof value === 'string') return value
  if (unit === 'millions') return formatCompact(value, provenance.currency)
  if (unit === 'percent') return formatPercent(value)
  if (unit === 'per-share') return `${formatNumber(value)} ${provenance.currency}`
  return formatNumber(value)
}

function Dcf({ company }: { company: ProviderCompany }) {
  if (company.dcf === null) {
    return (
      <Panel title="Discounted cash flow">
        <MissingData items={company.dcfMissing} />
      </Panel>
    )
  }
  const { assumptions, result } = company.dcf
  const money = (value: number | null) =>
    value === null ? NOT_AVAILABLE : `${formatNumber(value)} ${company.currency}`
  return (
    <Panel title="Discounted cash flow" subtitle="Calculated in this app from the provider’s reported figures">
      <MetricGrid
        items={[
          { label: 'Implied value per share', value: money(result.valuePerShare) },
          { label: 'Discount rate', value: formatPercent(assumptions.wacc * 100), hint: 'Estimated from beta' },
          { label: 'Growth, year 1', value: formatPercent(assumptions.revenueGrowth[0] * 100) },
          { label: 'Terminal growth', value: formatPercent(assumptions.terminalGrowth * 100), hint: 'Assumption' },
          { label: 'Operating margin', value: formatPercent(assumptions.operatingMargin * 100) },
          { label: 'Tax rate', value: formatPercent(assumptions.taxRate * 100) },
          { label: 'Working capital change', value: formatPercent(0), hint: 'Assumption, not a reported figure' },
        ]}
      />
    </Panel>
  )
}

/** Research on a real security, using only what the licensed provider reports. */
export function ProviderCompanyView({ symbol, source }: { symbol: string; source: FundamentalsSource }) {
  const [tab, setTab] = useState('financials')
  const [company, setCompany] = useState<ProviderCompany | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void loadProviderCompany(source, symbol, undefined, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) setCompany(loaded)
      })
      .catch(() => {})
    return () => {
      controller.abort()
    }
  }, [source, symbol, attempt])

  if (company === null) {
    return (
      <Panel title={symbol}>
        <p className="status" role="status">
          Loading {symbol}. This takes a few seconds because the provider limits how often it can be asked.
        </p>
      </Panel>
    )
  }

  return (
    <div className="stack">
      <Panel
        title={company.name === null ? symbol : `${company.name} (${symbol})`}
        subtitle="Real data from your configured provider"
        actions={
          company.problems.length === 0 ? null : (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setCompany(null)
                setAttempt(attempt + 1)
              }}
            >
              Try again
            </button>
          )
        }
      >
        <MissingData items={company.problems} />
        <Tabs label="Company sections" tabs={TABS} active={tab} onSelect={setTab} />
        <DataTable
          caption={`${symbol} ${tab}`}
          columns={['Metric', 'Value', 'Source', 'As of', 'Retrieved']}
          rows={company.metrics
            .filter((metric) => metric.section === tab)
            .map((metric) => ({
              key: metric.id,
              cells: [
                metric.label,
                display(metric),
                `${metric.data.provenance.provider}, ${metric.data.provenance.source}`,
                metric.data.provenance.asOf,
                `${metric.data.provenance.retrievedAt.slice(0, 16).replace('T', ' ')} UTC`,
              ],
            }))}
        />
      </Panel>
      {tab === 'valuation' ? <Dcf company={company} /> : null}
      <Disclaimer>
        Earnings estimates, ownership, technicals and news are not available from this connection. Nothing on this page
        comes from the synthetic sample dataset.
      </Disclaimer>
    </div>
  )
}
