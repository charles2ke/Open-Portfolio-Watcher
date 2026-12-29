import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadProviderCompany, resolveFundamentalsSource } from './fundamentalsProviders'
import type { ProviderCompany } from './fundamentalsProviders'

/** Shapes follow the provider's documentation; the values are made up. */
const payloads: Record<string, Record<string, unknown>> = {
  OVERVIEW: {
    Symbol: 'REAL', Name: 'Real Corp', Exchange: 'NYSE', Currency: 'USD', LatestQuarter: '2026-06-30',
    RevenueTTM: '1100000000', EPS: '2.5', ProfitMargin: '0.123', ReturnOnEquityTTM: 'None', MarketCapitalization: '2000000000',
    PERatio: '15', EVToEBITDA: '9', Beta: '1.1', SharesOutstanding: '100000000', DividendPerShare: '0.4',
    DividendYield: '0.02', ExDividendDate: '2026-08-01', DividendDate: 'None',
  },
  INCOME_STATEMENT: {
    annualReports: [
      { fiscalDateEnding: '2024-12-31', reportedCurrency: 'USD', totalRevenue: '800000000' },
      {
        fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', totalRevenue: '1000000000', grossProfit: '-',
        operatingIncome: '200000000', incomeBeforeTax: '180000000', incomeTaxExpense: '36000000',
        netIncome: '144000000', depreciationAndAmortization: '50000000',
      },
      'broken',
      { fiscalDateEnding: 'None' },
    ],
  },
  BALANCE_SHEET: {
    annualReports: [{ fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', shortLongTermDebtTotal: '300000000', cashAndCashEquivalentsAtCarryingValue: '100000000' }],
  },
  CASH_FLOW: {
    annualReports: [{ fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', capitalExpenditures: '60000000', dividendPayout: '40000000' }],
  },
}

const source = { provider: 'alphavantage', label: 'Alpha Vantage', apiKey: 'k&y' } as const

function stub(overrides: Record<string, unknown> = {}) {
  const mock = vi.fn((url: string) => {
    const name = new URL(url).searchParams.get('function')!
    const body = name in overrides ? overrides[name] : payloads[name]
    if (body instanceof Error) return Promise.reject(body)
    if (typeof body === 'number') return Promise.resolve(new Response('', { status: body }))
    return Promise.resolve(new Response(JSON.stringify(body)))
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

const metric = (company: ProviderCompany, id: string) => company.metrics.find((entry) => entry.id === id)?.data

beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('resolveFundamentalsSource', () => {
  it('needs a supported provider and a key', () => {
    expect(resolveFundamentalsSource({})).toBeNull()
    expect(resolveFundamentalsSource({ VITE_FUNDAMENTALS_PROVIDER: 'alphavantage' })).toBeNull()
    expect(resolveFundamentalsSource({ VITE_FUNDAMENTALS_PROVIDER: 'other', VITE_FUNDAMENTALS_API_KEY: 'k' })).toBeNull()
    expect(resolveFundamentalsSource({ VITE_FUNDAMENTALS_PROVIDER: 'AlphaVantage', VITE_FUNDAMENTALS_API_KEY: ' k ' })?.apiKey).toBe('k')
  })

  it('reuses the market key only for the same vendor', () => {
    expect(resolveFundamentalsSource({ VITE_MARKET_PROVIDER: 'alphavantage', VITE_MARKET_API_KEY: 'm' })?.apiKey).toBe('m')
    expect(
      resolveFundamentalsSource({ VITE_FUNDAMENTALS_PROVIDER: 'alphavantage', VITE_MARKET_PROVIDER: 'finnhub', VITE_MARKET_API_KEY: 'm' }),
    ).toBeNull()
  })
})

describe('loadProviderCompany', () => {
  it('maps sourced, dated metrics and keeps gaps as null', async () => {
    const mock = stub()
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(mock.mock.calls[0][0]).toContain('apikey=k%26y')
    expect(company).toMatchObject({ name: 'Real Corp', exchange: 'NYSE', currency: 'USD', problems: [], dcfMissing: [] })
    expect(metric(company, 'revenue-ttm')).toMatchObject({ value: 1100, provenance: { provider: 'Alpha Vantage', asOf: '2026-06-30' } })
    expect(metric(company, 'dividend-yield')).toMatchObject({ value: 2, provenance: { source: expect.stringContaining('no effective date') as string } })
    expect(metric(company, 'revenue-2025-12-31')).toMatchObject({ value: 1000, provenance: { asOf: '2025-12-31', source: 'Income statement' } })
    expect(metric(company, 'ex-dividend')?.value).toBe('2026-08-01')
    for (const id of ['roe', 'dividend-date', 'gross-profit-2025-12-31', 'forward-pe']) expect(metric(company, id)?.value).toBeNull()
  })

  it('feeds the shared DCF engine from reported inputs', async () => {
    stub()
    const { dcf } = await loadProviderCompany(source, 'REAL', 0)
    expect(dcf?.assumptions).toMatchObject({
      revenue: 1000, operatingMargin: 0.2, taxRate: 0.2, depreciationPercentOfRevenue: 0.05,
      capexPercentOfRevenue: 0.06, netDebt: 200, dilutedShares: 100, currentPrice: 20,
    })
    expect(dcf?.assumptions.revenueGrowth[4]).toBeCloseTo(0.025)
    expect(dcf?.result.valuePerShare).toBeGreaterThan(0)
  })

  it('withholds the DCF when an input is missing, not positive or in another currency', async () => {
    stub({ OVERVIEW: { ...payloads.OVERVIEW, Beta: 'None', SharesOutstanding: '0' } })
    expect((await loadProviderCompany(source, 'REAL', 0)).dcfMissing).toEqual(['shares', 'beta'])
    localStorage.clear()
    stub({ OVERVIEW: { ...payloads.OVERVIEW, Currency: 'EUR' } })
    expect((await loadProviderCompany(source, 'REAL', 0)).dcfMissing).toEqual(['statements in the same currency as the share price'])
  })

  it('reports each dataset it could not load and does not cache the result', async () => {
    stub({ OVERVIEW: { Information: 'limit k&y' }, INCOME_STATEMENT: { 'Error Message': 'bad' }, BALANCE_SHEET: 503, CASH_FLOW: new Error('offline') })
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(company.problems.map((problem) => problem.split(': ')[1])).toEqual([
      'the provider refused the request, usually because of its rate limit or plan.',
      'the provider has no data for REAL.',
      'the provider answered with status 503.',
      'the provider could not be reached.',
    ])
    expect(company.metrics.every((entry) => entry.data.value === null)).toBe(true)
    expect(company.dcf).toBeNull()
    const retry = stub({ OVERVIEW: { Note: 'limit' }, INCOME_STATEMENT: {}, BALANCE_SHEET: [], CASH_FLOW: { annualReports: null } })
    expect((await loadProviderCompany(source, 'REAL', 0)).problems).toHaveLength(3)
    expect(retry).toHaveBeenCalledTimes(4)
  })

  it('caches a complete result for a day and spaces its requests', async () => {
    const mock = stub()
    vi.useFakeTimers()
    const first = loadProviderCompany(source, 'REAL')
    await vi.advanceTimersByTimeAsync(100)
    expect(mock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(4000)
    await first
    await loadProviderCompany(source, 'REAL')
    expect(mock).toHaveBeenCalledTimes(4)
    vi.setSystemTime(Date.now() + 25 * 3600 * 1000)
    void loadProviderCompany(source, 'REAL')
    expect(mock).toHaveBeenCalledTimes(5)
  })

  it('ignores a damaged cache', async () => {
    localStorage.setItem('pw.research.fundamentalsCache', '[]')
    stub()
    expect((await loadProviderCompany(source, 'REAL', 0)).name).toBe('Real Corp')
  })
})
