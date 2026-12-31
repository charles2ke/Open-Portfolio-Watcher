import { numeric, record } from '../lib/quoteProviders'
import { readJSON, writeJSON } from '../lib/storage'
import { roundTo } from '../lib/numbers'
import { DEFAULT_TERMINAL_GROWTH, EQUITY_RISK_PREMIUM, RISK_FREE_RATE, valueDcf } from './dcf'
import type { DcfAssumptions, DcfResult } from './dcf'
import type { Provenance, Sourced } from './types'

/**
 * Fundamentals for real securities from a licensed provider.
 *
 * Real data never passes through the synthetic `CompanyRecord`: every metric
 * carries its own provenance and is `null` when the provider does not report it.
 */

export type MetricUnit = 'millions' | 'per-share' | 'percent' | 'number' | 'date'
export type MetricSection = 'financials' | 'valuation' | 'dividends'

export interface ProviderMetric {
  id: string
  label: string
  section: MetricSection
  unit: MetricUnit
  data: Sourced<number | string>
}

export interface ProviderCompany {
  symbol: string
  name: string | null
  exchange: string | null
  currency: string | null
  metrics: ProviderMetric[]
  dcf: { assumptions: DcfAssumptions; result: DcfResult } | null
  /** Inputs the discounted cash flow needs and the provider did not supply. */
  dcfMissing: string[]
  /** Datasets that could not be loaded, with the provider's explanation. */
  problems: string[]
}

export interface FundamentalsSource {
  provider: 'alphavantage'
  label: string
  apiKey: string
}

type Env = Record<string, string | undefined>

/** The configured provider, or `null` when the app runs on sample data only. */
export function resolveFundamentalsSource(env: Env): FundamentalsSource | null {
  const market = env.VITE_MARKET_PROVIDER?.trim().toLowerCase()
  const provider = env.VITE_FUNDAMENTALS_PROVIDER?.trim().toLowerCase() || market
  const apiKey = env.VITE_FUNDAMENTALS_API_KEY?.trim() || (market === provider ? env.VITE_MARKET_API_KEY?.trim() : '')
  if (provider !== 'alphavantage' || !apiKey) return null
  return { provider, label: 'Alpha Vantage', apiKey }
}

type Report = Record<string, unknown>
const DATASETS = ['OVERVIEW', 'INCOME_STATEMENT', 'BALANCE_SHEET', 'CASH_FLOW'] as const
type Dataset = (typeof DATASETS)[number]
const DATASET_LABELS: Record<Dataset, string> = {
  OVERVIEW: 'Company overview',
  INCOME_STATEMENT: 'Income statement',
  BALANCE_SHEET: 'Balance sheet',
  CASH_FLOW: 'Cash flow statement',
}

/** Alpha Vantage writes missing values as "None" or "-". */
function text(value: unknown): string | null {
  return typeof value === 'string' && !['', 'None', '-'].includes(value.trim()) ? value.trim() : null
}

function date(value: unknown): string | null {
  const raw = text(value)
  return raw !== null && /^\d{4}-\d{2}-\d{2}$/.test(raw) && raw !== '0000-00-00' ? raw : null
}

function scale(value: number | null, factor: number, decimals: number): number | null {
  return value === null ? null : roundTo(value * factor, decimals)
}

/** `[id, label, field, section, unit]` for values read from the overview. */
const OVERVIEW_FIELDS: [string, string, string, MetricSection, MetricUnit][] = [
  ['revenue-ttm', 'Revenue (last 12 months)', 'RevenueTTM', 'financials', 'millions'],
  ['eps', 'Earnings per share', 'EPS', 'financials', 'per-share'],
  ['profit-margin', 'Profit margin', 'ProfitMargin', 'financials', 'percent'],
  ['roe', 'Return on equity', 'ReturnOnEquityTTM', 'financials', 'percent'],
  ['market-cap', 'Market capitalisation', 'MarketCapitalization', 'valuation', 'millions'],
  ['pe', 'Price to earnings', 'PERatio', 'valuation', 'number'],
  ['forward-pe', 'Forward price to earnings', 'ForwardPE', 'valuation', 'number'],
  ['price-book', 'Price to book', 'PriceToBookRatio', 'valuation', 'number'],
  ['price-sales', 'Price to sales', 'PriceToSalesRatioTTM', 'valuation', 'number'],
  ['ev-ebitda', 'EV to EBITDA', 'EVToEBITDA', 'valuation', 'number'],
  ['beta', 'Beta', 'Beta', 'valuation', 'number'],
  ['dividend-share', 'Dividend per share', 'DividendPerShare', 'dividends', 'per-share'],
  ['dividend-yield', 'Dividend yield', 'DividendYield', 'dividends', 'percent'],
  ['ex-dividend', 'Ex-dividend date', 'ExDividendDate', 'dividends', 'date'],
  ['dividend-date', 'Payment date', 'DividendDate', 'dividends', 'date'],
]

/** Reported fundamentals; every other overview field depends on the market price. */
const REPORTED_FIELDS = ['revenue-ttm', 'eps', 'profit-margin', 'roe']

const STATEMENT_FIELDS: [Dataset, string, string, string, MetricSection][] = [
  ['INCOME_STATEMENT', 'revenue', 'Revenue', 'totalRevenue', 'financials'],
  ['INCOME_STATEMENT', 'gross-profit', 'Gross profit', 'grossProfit', 'financials'],
  ['INCOME_STATEMENT', 'operating-income', 'Operating income', 'operatingIncome', 'financials'],
  ['INCOME_STATEMENT', 'net-income', 'Net income', 'netIncome', 'financials'],
  ['BALANCE_SHEET', 'assets', 'Total assets', 'totalAssets', 'financials'],
  ['BALANCE_SHEET', 'liabilities', 'Total liabilities', 'totalLiabilities', 'financials'],
  ['BALANCE_SHEET', 'equity', 'Shareholders’ equity', 'totalShareholderEquity', 'financials'],
  ['CASH_FLOW', 'operating-cash-flow', 'Operating cash flow', 'operatingCashflow', 'financials'],
  ['CASH_FLOW', 'capex', 'Capital expenditure', 'capitalExpenditures', 'financials'],
  ['CASH_FLOW', 'dividends-paid', 'Dividends paid', 'dividendPayout', 'dividends'],
]

const YEARS_SHOWN = 3

function annualReports(payload: Report | undefined): Report[] {
  const reports = payload?.annualReports
  if (!Array.isArray(reports)) return []
  return reports
    .flatMap((entry) => {
      const report = record(entry)
      return report && date(report.fiscalDateEnding) ? [report] : []
    })
    .sort((a, b) => String(b.fiscalDateEnding).localeCompare(String(a.fiscalDateEnding)))
}

/** Maps raw Alpha Vantage payloads onto sourced metrics. */
export function parseAlphaVantageCompany(
  symbol: string,
  payloads: Partial<Record<Dataset, Report>>,
  problems: string[],
  retrievedAt: string,
): ProviderCompany {
  const overview = payloads.OVERVIEW ?? {}
  const currency = text(overview.Currency)
  const source = (dataset: Dataset, asOf: string, from: string | null, note = ''): Provenance => ({
    provider: 'Alpha Vantage',
    source: `${DATASET_LABELS[dataset]}${note}`,
    asOf,
    retrievedAt,
    currency: from ?? 'currency not reported',
  })
  const retrievedOn = retrievedAt.slice(0, 10)
  const quarter = date(overview.LatestQuarter)

  const metrics: ProviderMetric[] = OVERVIEW_FIELDS.map(([id, label, field, section, unit]) => {
    const reported = REPORTED_FIELDS.includes(id) && quarter !== null
    let value: number | string | null
    if (unit === 'date') value = date(overview[field])
    else if (unit === 'millions') value = scale(numeric(overview[field]), 1e-6, 2)
    else if (unit === 'percent') value = scale(numeric(overview[field]), 100, 2)
    else value = numeric(overview[field])
    return {
      id,
      label,
      section,
      unit,
      data: {
        value,
        provenance: reported
          ? source('OVERVIEW', quarter, currency)
          : source('OVERVIEW', retrievedOn, currency, ' (provider gives no effective date)'),
      },
    }
  })
  for (const [dataset, id, label, field, section] of STATEMENT_FIELDS) {
    const reports = annualReports(payloads[dataset]).slice(0, YEARS_SHOWN)
    if (reports.length === 0) {
      metrics.push({ id, label, section, unit: 'millions', data: { value: null, provenance: source(dataset, 'not available', currency) } })
    }
    for (const report of reports) {
      const asOf = String(report.fiscalDateEnding)
      metrics.push({
        id: `${id}-${asOf}`,
        label: `${label}, year to ${asOf}`,
        section,
        unit: 'millions',
        data: {
          value: scale(numeric(report[field]), 1e-6, 2),
          provenance: source(dataset, asOf, text(report.reportedCurrency)),
        },
      })
    }
  }
  return {
    symbol,
    name: text(overview.Name),
    exchange: text(overview.Exchange),
    currency,
    metrics,
    ...estimateDcf(overview, payloads, currency),
    problems,
  }
}

const FORECAST_YEARS = 5
const MIN_ANNUAL_PERIOD_GAP_MS = 300 * 24 * 60 * 60 * 1000
const MAX_ANNUAL_PERIOD_GAP_MS = 400 * 24 * 60 * 60 * 1000

/** Runs the shared DCF engine only when every input was actually reported. */
function estimateDcf(
  overview: Report,
  payloads: Partial<Record<Dataset, Report>>,
  currency: string | null,
): Pick<ProviderCompany, 'dcf' | 'dcfMissing'> {
  const incomeReports = annualReports(payloads.INCOME_STATEMENT)
  const income = incomeReports[0]
  const incomePeriod = income ? String(income.fiscalDateEnding) : null
  const incomePeriodTime = incomePeriod ? Date.parse(`${incomePeriod}T00:00:00Z`) : NaN
  const priorIncome = Number.isFinite(incomePeriodTime)
    ? incomeReports.find((report) => {
        const periodTime = Date.parse(`${String(report.fiscalDateEnding)}T00:00:00Z`)
        const gap = incomePeriodTime - periodTime
        return gap >= MIN_ANNUAL_PERIOD_GAP_MS && gap <= MAX_ANNUAL_PERIOD_GAP_MS
      })
    : undefined
  const balanceReports = annualReports(payloads.BALANCE_SHEET)
  const cashReports = annualReports(payloads.CASH_FLOW)
  const balance = incomePeriod
    ? balanceReports.find((report) => String(report.fiscalDateEnding) === incomePeriod)
    : undefined
  const cash = incomePeriod
    ? cashReports.find((report) => String(report.fiscalDateEnding) === incomePeriod)
    : undefined
  const inputs = {
    revenue: numeric(income?.totalRevenue),
    'prior-year revenue': numeric(priorIncome?.totalRevenue),
    'operating income': numeric(income?.operatingIncome),
    'income before tax': numeric(income?.incomeBeforeTax),
    'income tax': numeric(income?.incomeTaxExpense),
    depreciation: numeric(income?.depreciationAndAmortization),
    'capital expenditure': numeric(cash?.capitalExpenditures),
    debt: numeric(balance?.shortLongTermDebtTotal),
    'cash held': numeric(balance?.cashAndCashEquivalentsAtCarryingValue),
    shares: numeric(overview.SharesOutstanding),
    'market capitalisation': numeric(overview.MarketCapitalization),
    beta: numeric(overview.Beta),
    'EV to EBITDA': numeric(overview.EVToEBITDA),
  }
  const mustBePositive = ['revenue', 'prior-year revenue', 'income before tax', 'shares', 'market capitalisation']
  const missing = Object.entries(inputs)
    .filter(([name, value]) => value === null || (mustBePositive.includes(name) && value <= 0))
    .map(([name]) => name)
  if (
    incomePeriod !== null &&
    ((balanceReports.length > 0 && balance === undefined) ||
      (cashReports.length > 0 && cash === undefined))
  ) {
    missing.push('income, balance sheet and cash flow statements must cover the same fiscal period')
  }
  const currencies = [income, priorIncome, balance, cash].map((report) => text(report?.reportedCurrency))
  if (missing.length === 0 && currencies.some((entry) => entry === null || entry !== currency)) {
    missing.push('statements in the same currency as the share price')
  }
  if (missing.length > 0) return { dcf: null, dcfMissing: missing }

  const known = inputs as Record<keyof typeof inputs, number>
  const growth = known.revenue / known['prior-year revenue'] - 1
  const assumptions: DcfAssumptions = {
    revenue: known.revenue / 1e6,
    revenueGrowth: Array.from(
      { length: FORECAST_YEARS },
      (_, index) => growth + (DEFAULT_TERMINAL_GROWTH - growth) * ((index + 1) / FORECAST_YEARS),
    ),
    operatingMargin: known['operating income'] / known.revenue,
    taxRate: Math.min(1, Math.max(0, known['income tax'] / known['income before tax'])),
    depreciationPercentOfRevenue: known.depreciation / known.revenue,
    capexPercentOfRevenue: Math.abs(known['capital expenditure']) / known.revenue,
    workingCapitalPercentOfRevenue: 0,
    wacc: RISK_FREE_RATE + known.beta * EQUITY_RISK_PREMIUM,
    terminalGrowth: DEFAULT_TERMINAL_GROWTH,
    exitMultiple: known['EV to EBITDA'],
    netDebt: (known.debt - known['cash held']) / 1e6,
    dilutedShares: known.shares / 1e6,
    currentPrice: roundTo(known['market capitalisation'] / known.shares),
  }
  return { dcf: { assumptions, result: valueDcf(assumptions) }, dcfMissing: [] }
}

const CACHE_KEY = 'pw.research.fundamentalsCache'
const CACHE_MS = 24 * 60 * 60 * 1000
/** The free tier allows one request a second. */
export const REQUEST_GAP_MS = 1_200

type Cache = Record<string, { savedAt: number; company: ProviderCompany }>

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (milliseconds <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** The provider reports limits and bad keys as a message inside a 200 response. */
async function loadDataset(
  source: FundamentalsSource,
  dataset: Dataset,
  symbol: string,
  signal?: AbortSignal,
): Promise<{ payload: Report } | { problem: string }> {
  const label = DATASET_LABELS[dataset]
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  try {
    const response = await fetch(
      `https://www.alphavantage.co/query?function=${dataset}&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(source.apiKey)}`,
      { signal },
    )
    if (!response.ok) return { problem: `${label}: the provider answered with status ${response.status}.` }
    const payload = record(await response.json())
    if (payload && (payload.Note || payload.Information)) {
      return { problem: `${label}: the provider refused the request, usually because of its rate limit or plan.` }
    }
    if (!payload || payload['Error Message'] || Object.keys(payload).length === 0) {
      return { problem: `${label}: the provider has no data for ${symbol}.` }
    }
    return { payload }
  } catch (error) {
    if (signal?.aborted) throw error
    return { problem: `${label}: the provider could not be reached.` }
  }
}

interface ProviderRequestState {
  tail: Promise<void>
  nextAt: number
}

const providerRequestStates = new Map<string, ProviderRequestState>()

/** Serializes starts so overlapping lookups cannot reset or bypass provider spacing. */
async function waitForProviderTurn(
  source: FundamentalsSource,
  gap: number,
  signal?: AbortSignal,
): Promise<void> {
  const key = source.provider
  const state = providerRequestStates.get(key) ?? { tail: Promise.resolve(), nextAt: 0 }
  const turn = state.tail.then(async () => {
    await wait(Math.max(0, state.nextAt - Date.now()), signal)
    state.nextAt = Date.now() + gap
  })
  state.tail = turn.catch(() => {})
  providerRequestStates.set(key, state)
  await turn
}

/** Loads one company, one request at a time. Complete results are cached for a day. */
export async function loadProviderCompany(
  source: FundamentalsSource,
  symbol: string,
  gap = REQUEST_GAP_MS,
  signal?: AbortSignal,
): Promise<ProviderCompany> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  const cache = record(readJSON<unknown>(CACHE_KEY, {})) as Cache | null
  const cached = cache?.[symbol]
  if (cached && Date.now() - cached.savedAt < CACHE_MS) return cached.company

  const payloads: Partial<Record<Dataset, Report>> = {}
  const problems: string[] = []
  for (const dataset of DATASETS) {
    await waitForProviderTurn(source, gap, signal)
    const result = await loadDataset(source, dataset, symbol, signal)
    if ('payload' in result) payloads[dataset] = result.payload
    else problems.push(result.problem)
  }
  const company = parseAlphaVantageCompany(symbol, payloads, problems, new Date().toISOString())
  if (problems.length === 0 && !signal?.aborted) {
    const now = Date.now()
    const freshCache = Object.fromEntries(
      Object.entries(cache ?? {}).filter(([, entry]) => {
        const savedAt = numeric(record(entry)?.savedAt)
        return savedAt !== null && now - savedAt < CACHE_MS
      }),
    )
    writeJSON(CACHE_KEY, { ...freshCache, [symbol]: { savedAt: now, company } })
  }
  return company
}
