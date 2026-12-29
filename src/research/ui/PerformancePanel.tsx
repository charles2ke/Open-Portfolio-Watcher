import { benchmarkStatistics } from '../builder'
import { formatCurrency, formatPercent, NOT_AVAILABLE } from '../format'
import { baseCurrency } from '../ledger'
import { measurePerformance, valuationDate } from '../performance'
import { AS_OF } from '../universe'
import { Disclaimer, MetricGrid, MissingData, Panel } from './primitives'
import type { NetWorthSettings } from '../netWorth'
import type { Portfolio } from '../types'

interface Props {
  portfolio: Portfolio
  settings: NetWorthSettings
  today: string
}

/** Time-weighted and money-weighted returns, with the reason when one is missing. */
export function PerformancePanel({ portfolio, settings, today }: Props) {
  const end = valuationDate(portfolio, today)
  const result = measurePerformance(portfolio, settings, end)
  const benchmark = benchmarkStatistics(portfolio.benchmark)
  const money = (value: number | null) =>
    value === null ? NOT_AVAILABLE : formatCurrency(value, baseCurrency(portfolio))
  const percent = (value: number | null) => (value === null ? NOT_AVAILABLE : formatPercent(value))

  return (
    <Panel title="Performance" subtitle={`${result.start ?? 'No start date'} to ${result.end}${end === today ? '' : ' (last sample close)'}`}>
      <MetricGrid
        items={[
          {
            label: 'Time-weighted return',
            value: percent(result.timeWeighted),
            hint: 'Whole period, ignores the timing of your trades',
          },
          {
            label: 'Money-weighted return (IRR)',
            value: percent(result.moneyWeighted),
            hint: 'Per year, reflects the timing of your trades',
          },
          {
            label: 'Modified Dietz return',
            value: percent(result.modifiedDietz),
            hint: 'Whole period, needs no daily prices',
          },
          { label: 'Gain including dividends', value: money(result.gain) },
          { label: 'Starting value', value: money(result.startValue) },
          { label: 'Paid in', value: money(result.invested) },
          { label: 'Taken out', value: money(result.withdrawn) },
          { label: 'Current value', value: money(result.endValue) },
          ...(benchmark
            ? [
                {
                  label: 'Benchmark, assumed yearly return',
                  value: formatPercent(benchmark.expectedReturn),
                  hint: 'A planning assumption, not measured performance',
                },
              ]
            : []),
        ]}
      />
      <MissingData items={result.reasons} />
      <Disclaimer>
        Covers investments only, not the cash balance. Annualising a period shorter than a year exaggerates the result.
        Sample securities are valued at their last synthetic close ({AS_OF}).
      </Disclaimer>
    </Panel>
  )
}
