import { useMemo, useState } from 'react'
import {
  buildHoldings,
  concentration,
  correlationMatrix,
  exposureBy,
  riskHeatMap,
  riskMetrics,
  runStressTests,
} from '../risk'
import {
  ASSET_CLASS_LABELS,
  BENCHMARKS,
  allocateContribution,
  benchmarkStatistics,
  compareToCurrent,
  portfolioStatistics,
  rebalancingRules,
  targetAllocation,
  taxConsiderations,
} from '../builder'
import { dividendPortfolio } from '../dividends'
import { exposureMap } from '../macro'
import { formatCurrency, formatNumber, formatPercent, localDate, NOT_AVAILABLE } from '../format'
import { actionAffectedTickers, baseCurrency, recordTransactions, TRANSACTION_LABELS } from '../ledger'
import { holdingValuationPrice } from '../netWorth'
import { getCompany } from '../universe'
import { DataTable, Disclaimer, MetricGrid, Panel } from './primitives'
import { assetClassFor } from './assetClass'
import type { InvestorProfile, Portfolio, Transaction } from '../types'

interface Props {
  portfolio: Portfolio
  profile: InvestorProfile
  onChangePortfolio: (portfolio: Portfolio) => void
  onChangeProfile: (profile: InvestorProfile) => void
  onOpenCompany: (ticker: string) => void
  onSaveReport: (
    module: string,
    ticker: string | null,
    assumptions: Record<string, number | string | null>,
    snapshot: Record<string, number | string | null>,
  ) => void
}

export function PortfolioView({
  portfolio,
  profile,
  onChangePortfolio,
  onChangeProfile,
  onOpenCompany,
  onSaveReport,
}: Props) {
  const [ticker, setTicker] = useState('')
  const [quantity, setQuantity] = useState(0)
  const [includeAlternatives, setIncludeAlternatives] = useState(false)
  const [status, setStatus] = useState('')
  const currency = baseCurrency(portfolio)
  const actionAffected = useMemo(
    () => actionAffectedTickers(portfolio),
    [portfolio],
  )

  const valuations = portfolio.positions.map((position) => {
    const company = getCompany(position.ticker)
    const manual = portfolio.prices?.[position.ticker]
    const quote = holdingValuationPrice(portfolio, position.ticker, actionAffected)
    const price = quote !== null && Number.isFinite(quote.price) && quote.price > 0 ? quote.price : null
    const quoteCurrency = quote?.currency ?? company?.security.currency
    const value = price !== null && quoteCurrency === currency && Number.isFinite(position.quantity)
      ? position.quantity * price : null
    return { position, company, manual, price, value, quoteCurrency }
  })
  const supportedPositions = useMemo(
    () =>
      portfolio.positions.filter((position) => {
        const company = getCompany(position.ticker)
        return (
          company !== undefined &&
          company.security.currency === currency &&
          !actionAffected.has(position.ticker) &&
          portfolio.prices?.[position.ticker] === undefined &&
          Number.isFinite(position.quantity) &&
          Number.isFinite(company.prices[company.prices.length - 1]?.close) &&
          company.prices[company.prices.length - 1].close > 0
        )
      }),
    [portfolio.positions, portfolio.prices, currency, actionAffected],
  )
  const holdings = useMemo(
    () => buildHoldings(supportedPositions, portfolio.cash, currency),
    [supportedPositions, portfolio.cash, currency],
  )
  const metrics = riskMetrics(holdings)
  const conc = concentration(holdings)
  const unvalued = [...new Set(valuations.filter(({ value }) => value === null).map(({ position }) => position.ticker))]
  const omitted = [...new Set(portfolio.positions
    .filter((position) => !supportedPositions.includes(position))
    .map((position) => position.ticker))]
  const totalValue = unvalued.length === 0
    ? valuations.reduce((sum, { value }) => sum + value!, portfolio.cash)
    : null
  const riskUnavailable = totalValue === null || totalValue <= 0 || omitted.length > 0
  const matrix = correlationMatrix(
    supportedPositions.map((position) => position.ticker),
  )
  const stress = runStressTests(holdings)
  const heatMap = riskHeatMap(holdings, metrics)
  const target = targetAllocation(profile, includeAlternatives)
  const currentByClass = holdings.map((holding) => ({
    assetClass: assetClassFor(holding),
    value: holding.value,
  }))
  const comparison = compareToCurrent(target, currentByClass)
  const contribution = allocateContribution(target, comparison, profile.monthlyContribution)
  const statistics = portfolioStatistics(target)
  const benchmark = benchmarkStatistics(portfolio.benchmark)
  const income = dividendPortfolio(
    holdings
      .filter((holding) => holding.ticker !== 'CASH')
      .map((holding) => ({ ticker: holding.ticker, value: holding.value })),
  )
  const macroExposure = exposureMap(
    holdings
      .filter((holding) => holding.ticker !== 'CASH')
      .map((holding) => ({ ticker: holding.ticker, sector: holding.sector, weight: holding.weight * 100 })),
  )

  function addPosition() {
    const company = getCompany(ticker.toUpperCase())
    if (!company || quantity <= 0) {
      setStatus('Enter a known ticker and a positive quantity.')
      return
    }
    const symbol = company.security.ticker
    const price = company.prices[company.prices.length - 1].close
    const transaction: Transaction = {
      id: `txn-${Date.now()}`,
      date: localDate(),
      ticker: symbol,
      type: 'buy',
      quantity,
      price,
    }
    onChangePortfolio(recordTransactions(portfolio, [transaction]))
    setTicker('')
    setQuantity(0)
    setStatus(`${symbol} added.`)
  }

  return (
    <div className="stack">
      <Panel title={portfolio.name} subtitle="Positions, cash and benchmark">
        <MetricGrid
          items={[
            { label: 'Total value', value: totalValue === null ? NOT_AVAILABLE : formatCurrency(totalValue, currency, 0) },
            { label: 'Cash', value: formatCurrency(portfolio.cash, currency, 0) },
            { label: 'Positions', value: String(portfolio.positions.length) },
            { label: 'Transactions', value: String(portfolio.transactions.length) },
          ]}
        />
        <div className="filters__row">
          <label>
            Ticker
            <input type="text" value={ticker} onChange={(event) => setTicker(event.target.value)} />
          </label>
          <label>
            Quantity
            <input
              type="number"
              value={quantity}
              onChange={(event) => setQuantity(Number(event.target.value))}
            />
          </label>
          <button type="button" className="btn btn--sm" onClick={addPosition}>
            Add position
          </button>
          <label>
            Cash
            <input
              type="number"
              value={portfolio.cash}
              onChange={(event) => onChangePortfolio({ ...portfolio, cash: Number(event.target.value) })}
            />
          </label>
          <label>
            Benchmark
            <select
              value={portfolio.benchmark}
              onChange={(event) => onChangePortfolio({ ...portfolio, benchmark: event.target.value })}
            >
              {BENCHMARKS.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {status === '' ? null : (
          <p className="status" role="status">
            {status}
          </p>
        )}
        {unvalued.length > 0 ? (
          <div className="empty">
            <p>Portfolio value is unavailable because these holdings cannot be valued in {currency}: {unvalued.join(', ')}.</p>
          </div>
        ) : null}
        <DataTable
          caption="Current positions"
          columns={['Ticker', 'Quantity', 'Price', 'Value', 'Weight', 'Sector', 'Currency', '']}
          rows={[...valuations.map(({ position, company, manual, price, value, quoteCurrency }) => ({
            key: position.ticker,
            cells: [
              company && !manual ? (
                <button key="ticker" type="button" className="link" onClick={() => onOpenCompany(position.ticker)}>
                  {position.ticker}
                </button>
              ) : position.ticker,
              formatNumber(position.quantity, Number.isInteger(position.quantity) ? 0 : 4),
              price === null ? NOT_AVAILABLE : formatNumber(price),
              value === null ? NOT_AVAILABLE : formatNumber(value, 0),
              totalValue === null || totalValue <= 0 || value === null ? NOT_AVAILABLE : formatPercent((value / totalValue) * 100),
              company && !manual ? company.security.sector : NOT_AVAILABLE,
              quoteCurrency ?? NOT_AVAILABLE,
              <button
                key="remove"
                type="button"
                className="btn btn--ghost btn--sm"
                aria-label={company && !manual ? undefined : `Remove ${position.ticker}`}
                onClick={() =>
                  onChangePortfolio({
                    ...portfolio,
                    positions: portfolio.positions.filter((entry) => entry.ticker !== position.ticker),
                  })
                }
              >
                Remove
              </button>,
            ],
          })), ...holdings.filter((holding) => holding.ticker === 'CASH').map((holding) => ({
            key: holding.ticker,
            cells: [
              'CASH', formatNumber(holding.quantity, 0), formatNumber(holding.price),
              formatNumber(holding.value, 0),
              totalValue === null || totalValue <= 0 ? NOT_AVAILABLE : formatPercent((holding.value / totalValue) * 100),
              holding.sector, holding.currency, null,
            ],
          }))]}
        />
      </Panel>

      <Panel title="Risk metrics">
        {totalValue !== null && totalValue <= 0 ? (
          <p className="empty">Portfolio weights, risk metrics and allocation analysis require positive net value.</p>
        ) : null}
        {omitted.length > 0 ? (
          <p className="empty">Risk metrics are unavailable because sample price histories do not support: {omitted.join(', ')}.</p>
        ) : null}
        <MetricGrid
          items={[
            { label: 'Annualised volatility', value: riskUnavailable ? NOT_AVAILABLE : formatPercent(metrics.annualVolatility) },
            { label: 'Portfolio beta', value: riskUnavailable ? NOT_AVAILABLE : formatNumber(metrics.beta, 3) },
            { label: 'Maximum drawdown', value: riskUnavailable ? NOT_AVAILABLE : formatPercent(metrics.maxDrawdown) },
            { label: 'Value at risk (95%, daily)', value: riskUnavailable ? NOT_AVAILABLE : formatPercent(metrics.valueAtRisk95) },
            { label: 'Expected shortfall (95%)', value: riskUnavailable ? NOT_AVAILABLE : formatPercent(metrics.expectedShortfall95) },
            { label: 'Return/volatility ratio', value: riskUnavailable ? NOT_AVAILABLE : formatNumber(metrics.sharpeLike, 3) },
            {
              label: 'Days to liquidate',
              value: riskUnavailable || metrics.liquidityDays === null ? NOT_AVAILABLE : formatNumber(metrics.liquidityDays),
            },
            { label: 'Rate sensitivity score', value: riskUnavailable ? NOT_AVAILABLE : formatNumber(metrics.rateSensitivity) },
            { label: 'Largest position', value: riskUnavailable ? NOT_AVAILABLE : formatPercent(conc.topPositionPercent) },
            { label: 'Top five positions', value: riskUnavailable ? NOT_AVAILABLE : formatPercent(conc.topFivePercent) },
            { label: 'Herfindahl index', value: riskUnavailable ? NOT_AVAILABLE : formatNumber(conc.herfindahl, 4) },
          ]}
        />
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            onSaveReport(
              'Portfolio risk',
              null,
              {
                positions: portfolio.positions.length,
                analyzedPositions: supportedPositions.length,
                cash: portfolio.cash,
                omittedHoldings: omitted.join(', '),
                complete: riskUnavailable ? 'false' : 'true',
                riskUnavailableReason: omitted.length > 0 ? 'Omitted holdings' : totalValue !== null && totalValue <= 0 ? 'Non-positive net value' : null,
              },
              {
                totalValue,
                beta: riskUnavailable ? null : metrics.beta,
                annualVolatility: riskUnavailable ? null : metrics.annualVolatility,
                valueAtRisk95: riskUnavailable ? null : metrics.valueAtRisk95,
                maxDrawdown: riskUnavailable ? null : metrics.maxDrawdown,
                complete: riskUnavailable ? 'false' : 'true',
                omittedHoldings: omitted.join(', '),
              },
            )
            setStatus(omitted.length > 0
              ? 'Risk report saved with unavailable metrics because holdings are omitted.'
              : riskUnavailable ? 'Risk report saved with unavailable metrics because net value is not positive.'
              : 'Risk report saved.')
          }}
        >
          Save risk report
        </button>
      </Panel>

      {!riskUnavailable ? <>
      {(['sector', 'country', 'currency'] as const).map((key) => (
        <Panel key={key} title={`${key} exposure`}>
          <DataTable
            caption={`Exposure by ${key}`}
            columns={[key, 'Value', 'Share']}
            rows={exposureBy(holdings, key).map((slice) => ({
              key: slice.label,
              cells: [slice.label, formatNumber(slice.value, 0), formatPercent(slice.percent)],
            }))}
          />
        </Panel>
      ))}

      <Panel title="Correlation matrix">
        <DataTable
          caption="Pairwise correlation of holdings"
          columns={['', ...matrix.tickers]}
          rows={matrix.matrix.map((row, index) => ({
            key: matrix.tickers[index],
            cells: [matrix.tickers[index], ...row.map((value) => formatNumber(value, 2))],
          }))}
        />
      </Panel>

      <Panel title="Stress scenarios">
        <DataTable
          caption="Stress test results"
          columns={['Scenario', 'Portfolio impact', 'Value impact', 'Most affected', 'Description']}
          rows={stress.map((scenario) => ({
            key: scenario.id,
            cells: [
              scenario.label,
              formatPercent(scenario.portfolioImpactPercent),
              formatNumber(scenario.portfolioImpactValue, 0),
              scenario.worstHoldings.map((entry) => `${entry.ticker} ${entry.impactPercent}%`).join(', '),
              scenario.description,
            ],
          }))}
        />
        <Disclaimer>
          Stress estimates apply historical sensitivities to a hypothetical shock. They illustrate exposure; they are
          not guaranteed outcomes.
        </Disclaimer>
      </Panel>

      <Panel title="Risk heat map">
        <DataTable
          caption="Risk heat map"
          columns={['Risk', 'Exposure', 'Severity', 'Contributors', 'Potential mitigation']}
          rows={heatMap.map((row) => ({
            key: row.risk,
            cells: [
              row.risk,
              row.exposure,
              <span key="severity" className={`pill is-${row.severity}`}>
                {row.severity}
              </span>,
              row.contributors.join(', '),
              row.mitigation,
            ],
          }))}
        />
      </Panel>

      </> : null}
      <Panel title="Investor profile">
        <div className="filters">
          <label>
            Investment amount
            <input
              type="number"
              value={profile.investmentAmount}
              onChange={(event) =>
                onChangeProfile({ ...profile, investmentAmount: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Horizon (years)
            <input
              type="number"
              value={profile.horizonYears}
              onChange={(event) => onChangeProfile({ ...profile, horizonYears: Number(event.target.value) })}
            />
          </label>
          <label>
            Risk tolerance
            <select
              value={profile.riskTolerance}
              onChange={(event) =>
                onChangeProfile({
                  ...profile,
                  riskTolerance: event.target.value as InvestorProfile['riskTolerance'],
                })
              }
            >
              <option value="conservative">Conservative</option>
              <option value="balanced">Balanced</option>
              <option value="growth">Growth</option>
              <option value="aggressive">Aggressive</option>
            </select>
          </label>
          <label>
            Income requirement (%)
            <input
              type="number"
              value={profile.incomeNeedPercent}
              onChange={(event) =>
                onChangeProfile({ ...profile, incomeNeedPercent: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Liquidity reserve (%)
            <input
              type="number"
              value={profile.liquidityReservePercent}
              onChange={(event) =>
                onChangeProfile({ ...profile, liquidityReservePercent: Number(event.target.value) })
              }
            />
          </label>
          <label>
            Account type
            <select
              value={profile.accountType}
              onChange={(event) =>
                onChangeProfile({
                  ...profile,
                  accountType: event.target.value as InvestorProfile['accountType'],
                })
              }
            >
              <option value="taxable">Taxable</option>
              <option value="tax-deferred">Tax deferred</option>
              <option value="tax-free">Tax free</option>
            </select>
          </label>
          <label>
            Monthly contribution
            <input
              type="number"
              value={profile.monthlyContribution}
              onChange={(event) =>
                onChangeProfile({ ...profile, monthlyContribution: Number(event.target.value) })
              }
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={includeAlternatives}
              onChange={(event) => setIncludeAlternatives(event.target.checked)}
            />
            Include alternatives
          </label>
        </div>
      </Panel>

      <Panel title="Target allocation" subtitle="Core and satellite sleeves with example ETFs">
        <DataTable
          caption="Target allocation"
          columns={['Asset class', 'Target', 'Role', 'Example ETF']}
          rows={target.map((slice) => ({
            key: slice.assetClass,
            cells: [
              ASSET_CLASS_LABELS[slice.assetClass],
              formatPercent(slice.targetPercent),
              slice.role,
              slice.exampleEtf,
            ],
          }))}
        />
        <MetricGrid
          items={[
            { label: 'Expected return', value: formatPercent(statistics.expectedReturn) },
            { label: 'Expected volatility', value: formatPercent(statistics.volatility) },
            { label: 'Income yield', value: formatPercent(statistics.incomeYield) },
            {
              label: 'Benchmark expected return',
              value: benchmark === null ? NOT_AVAILABLE : formatPercent(benchmark.expectedReturn),
            },
            {
              label: 'Benchmark volatility',
              value: benchmark === null ? NOT_AVAILABLE : formatPercent(benchmark.volatility),
            },
          ]}
        />
      </Panel>

      {!riskUnavailable ? <Panel title="Current versus target">
        <DataTable
          caption="Rebalancing plan"
          columns={['Asset class', 'Target', 'Current', 'Drift', 'Trade', 'Action']}
          rows={comparison.map((row) => ({
            key: row.assetClass,
            cells: [
              ASSET_CLASS_LABELS[row.assetClass],
              formatPercent(row.targetPercent),
              formatPercent(row.currentPercent),
              formatPercent(row.driftPercent),
              formatNumber(row.tradeValue, 0),
              row.action,
            ],
          }))}
        />
        <DataTable
          caption="Contribution allocation"
          columns={['Asset class', 'Amount']}
          rows={contribution.map((entry) => ({
            key: entry.assetClass,
            cells: [ASSET_CLASS_LABELS[entry.assetClass], formatNumber(entry.amount, 0)],
          }))}
        />
        <h4>Rebalancing rules</h4>
        <ul className="dashboard__list">
          {rebalancingRules(profile).map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
        <h4>Tax context</h4>
        <ul className="dashboard__list">
          {taxConsiderations(profile).map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
        <Disclaimer>
          Tax notes are general context about account types, not personalised tax advice.
        </Disclaimer>
      </Panel> : null}

      <Panel title="Dividend income">
        <MetricGrid
          items={[
            { label: 'Weighted yield', value: omitted.length > 0 ? NOT_AVAILABLE : formatPercent(income.weightedYieldPercent) },
            { label: 'Estimated annual income', value: omitted.length > 0 ? NOT_AVAILABLE : formatNumber(income.annualIncome, 0) },
            { label: 'Estimated quarterly income', value: omitted.length > 0 ? NOT_AVAILABLE : formatNumber(income.quarterlyIncome, 0) },
            { label: 'Estimated monthly income', value: omitted.length > 0 ? NOT_AVAILABLE : formatNumber(income.monthlyIncome, 0) },
          ]}
        />
        {omitted.length > 0 ? (
          <p className="empty">Dividend income is unavailable because these holdings are omitted: {omitted.join(', ')}.</p>
        ) : <>
        <DataTable
          caption="Income by sector"
          columns={['Sector', 'Income', 'Share']}
          rows={income.bySector.map((entry) => ({
            key: entry.label,
            cells: [entry.label, formatNumber(entry.income, 0), formatPercent(entry.percent)],
          }))}
        />
        {income.unavailable.length > 0 ? (
          <p className="empty">
            No dividend data for: {income.unavailable.join(', ')}. These holdings are excluded rather than assumed to
            yield zero; the income figures above are partial.
          </p>
        ) : null}
        </>}
      </Panel>

      {!riskUnavailable ? <Panel title="Macro exposure">
        <DataTable
          caption="Macro factor exposure"
          columns={['Factor', 'Sensitivity', 'Affected holdings', 'Mechanism']}
          rows={macroExposure.map((row) => ({
            key: row.factor,
            cells: [
              row.label,
              formatNumber(row.sensitivity, 2),
              row.holdings.map((holding) => holding.ticker).join(', '),
              row.mechanism,
            ],
          }))}
        />
      </Panel> : null}

      <Panel title="Transactions">
        <DataTable
          caption="Transaction history"
          columns={['Date', 'Ticker', 'Type', 'Quantity', 'Price']}
          rows={portfolio.transactions.map((transaction) => ({
            key: transaction.id,
            cells: [
              transaction.date,
              transaction.ticker,
              TRANSACTION_LABELS[transaction.type],
              formatNumber(transaction.quantity, Number.isInteger(transaction.quantity) ? 0 : 4),
              formatNumber(transaction.price),
            ],
          }))}
        />
      </Panel>
    </div>
  )
}
