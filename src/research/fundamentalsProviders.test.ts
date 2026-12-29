import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveFundamentalsSource } from './fundamentalsProviders'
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

let loadProviderCompany: typeof import('./fundamentalsProviders').loadProviderCompany
beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  ;({ loadProviderCompany } = await import('./fundamentalsProviders'))
})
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

  it('withholds the DCF when annual reports are more than 400 days apart', async () => {
    stub({
      INCOME_STATEMENT: {
        annualReports: [
          { fiscalDateEnding: '2024-01-01', reportedCurrency: 'USD', totalRevenue: '800000000' },
          {
            fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', totalRevenue: '1000000000',
            operatingIncome: '200000000', incomeBeforeTax: '180000000', incomeTaxExpense: '36000000',
            depreciationAndAmortization: '50000000',
          },
        ],
      },
    })
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(company.dcf).toBeNull()
    expect(company.dcfMissing).toContain('prior-year revenue')
  })

  it('accepts adjacent annual reports with shifted fiscal year-end dates', async () => {
    stub({
      INCOME_STATEMENT: {
        annualReports: [
          { fiscalDateEnding: '2024-12-28', reportedCurrency: 'USD', totalRevenue: '800000000' },
          {
            fiscalDateEnding: '2025-12-27', reportedCurrency: 'USD', totalRevenue: '1000000000',
            operatingIncome: '200000000', incomeBeforeTax: '180000000', incomeTaxExpense: '36000000',
            depreciationAndAmortization: '50000000',
          },
        ],
      },
      BALANCE_SHEET: {
        annualReports: [{
          fiscalDateEnding: '2025-12-27', reportedCurrency: 'USD',
          shortLongTermDebtTotal: '300000000', cashAndCashEquivalentsAtCarryingValue: '100000000',
        }],
      },
      CASH_FLOW: {
        annualReports: [{
          fiscalDateEnding: '2025-12-27', reportedCurrency: 'USD', capitalExpenditures: '60000000',
        }],
      },
    })
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(company.dcfMissing).toEqual([])
    expect(company.dcf).not.toBeNull()
  })

  it('withholds the DCF when prior-year income is reported in another currency', async () => {
    stub({
      INCOME_STATEMENT: {
        annualReports: [
          { fiscalDateEnding: '2024-12-31', reportedCurrency: 'EUR', totalRevenue: '800000000' },
          {
            fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', totalRevenue: '1000000000',
            operatingIncome: '200000000', incomeBeforeTax: '180000000', incomeTaxExpense: '36000000',
            depreciationAndAmortization: '50000000',
          },
        ],
      },
    })
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(company.dcf).toBeNull()
    expect(company.dcfMissing).toContain('statements in the same currency as the share price')
  })

  it('withholds the DCF when the latest statements do not cover the income fiscal period', async () => {
    stub({
      BALANCE_SHEET: {
        annualReports: [{
          fiscalDateEnding: '2024-12-31', reportedCurrency: 'USD',
          shortLongTermDebtTotal: '300000000', cashAndCashEquivalentsAtCarryingValue: '100000000',
        }],
      },
      CASH_FLOW: {
        annualReports: [{
          fiscalDateEnding: '2024-12-31', reportedCurrency: 'USD',
          capitalExpenditures: '60000000',
        }],
      },
    })
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(company.dcf).toBeNull()
    expect(company.dcfMissing).toContain('income, balance sheet and cash flow statements must cover the same fiscal period')
  })

  it('uses matching historical statements instead of unrelated latest report dates', async () => {
    stub({
      BALANCE_SHEET: {
        annualReports: [
          { fiscalDateEnding: '2026-12-31', reportedCurrency: 'USD', shortLongTermDebtTotal: '999000000', cashAndCashEquivalentsAtCarryingValue: '999000000' },
          { fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', shortLongTermDebtTotal: '300000000', cashAndCashEquivalentsAtCarryingValue: '100000000' },
        ],
      },
      CASH_FLOW: {
        annualReports: [
          { fiscalDateEnding: '2024-12-31', reportedCurrency: 'USD', capitalExpenditures: '70000000' },
          { fiscalDateEnding: '2025-12-31', reportedCurrency: 'USD', capitalExpenditures: '60000000' },
        ],
      },
    })
    const company = await loadProviderCompany(source, 'REAL', 0)
    expect(company.dcfMissing).toEqual([])
    expect(company.dcf?.assumptions.netDebt).toBe(200)
    expect(company.dcf?.assumptions.capexPercentOfRevenue).toBe(0.06)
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
    const cache = JSON.parse(localStorage.getItem('pw.research.fundamentalsCache')!)
    cache.REAL.savedAt -= 25 * 3600 * 1000
    localStorage.setItem('pw.research.fundamentalsCache', JSON.stringify(cache))
    const expired = loadProviderCompany(source, 'REAL')
    await vi.advanceTimersByTimeAsync(1200)
    expect(mock).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(4000)
    await expired
  })

  it('prunes expired cache entries when writing a successful refresh', async () => {
    const mock = stub()
    await loadProviderCompany(source, 'REAL', 0)
    const cache = JSON.parse(localStorage.getItem('pw.research.fundamentalsCache')!)
    cache.REAL.savedAt -= 25 * 3600 * 1000
    cache.RETAINED = { savedAt: Date.now(), company: cache.REAL.company }
    localStorage.setItem('pw.research.fundamentalsCache', JSON.stringify(cache))

    await loadProviderCompany(source, 'OTHER', 0)

    const refreshedCache = JSON.parse(localStorage.getItem('pw.research.fundamentalsCache')!)
    expect(refreshedCache).not.toHaveProperty('REAL')
    expect(refreshedCache).toHaveProperty('RETAINED')
    expect(refreshedCache.OTHER.company.symbol).toBe('OTHER')
    expect(mock).toHaveBeenCalledTimes(8)
  })

  it('ignores a damaged cache', async () => {
    localStorage.setItem('pw.research.fundamentalsCache', '[]')
    stub()
    expect((await loadProviderCompany(source, 'REAL', 0)).name).toBe('Real Corp')
  })

  it('cancels while waiting between dataset requests', async () => {
    vi.useFakeTimers()
    const mock = stub()
    const controller = new AbortController()
    const loading = loadProviderCompany(source, 'REAL', 100, controller.signal)
    await vi.advanceTimersByTimeAsync(0)
    expect(mock).toHaveBeenCalledTimes(1)
    const rejected = expect(loading).rejects.toBeInstanceOf(DOMException)
    controller.abort()
    await vi.advanceTimersByTimeAsync(100)
    await rejected
  })

  it('does not start an already cancelled lookup or a cancelled queued lookup', async () => {
    const mock = stub()
    const alreadyCancelled = new AbortController()
    alreadyCancelled.abort()
    await expect(loadProviderCompany(source, 'REAL', 0, alreadyCancelled.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(mock).not.toHaveBeenCalled()

    const controller = new AbortController()
    const loading = loadProviderCompany(source, 'REAL', 0, controller.signal)
    const rejected = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    await rejected
    expect(mock).not.toHaveBeenCalled()
  })

  it('stops if cancellation occurs after a provider turn is granted', async () => {
    const mock = stub()
    const controller = new AbortController()
    const now = Date.now()
    let calls = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => {
      if (++calls === 2) controller.abort()
      return now
    })
    try {
      await expect(loadProviderCompany(source, 'REAL', 0, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
      expect(mock).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it('propagates cancellation of an in-flight request', async () => {
    const controller = new AbortController()
    let started: () => void = () => {}
    const requestStarted = new Promise<void>((resolve) => { started = resolve })
    const mock = vi.fn((_url: string, options: RequestInit) => new Promise<Response>((_resolve, reject) => {
      options.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      started()
    }))
    vi.stubGlobal('fetch', mock)
    const loading = loadProviderCompany(source, 'REAL', 0, controller.signal)
    const rejected = expect(loading).rejects.toMatchObject({ name: 'AbortError' })
    await requestStarted
    controller.abort()
    await rejected
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('does not cache a response cancelled during the final dataset', async () => {
    const controller = new AbortController()
    const mock = vi.fn((url: string) => {
      const name = new URL(url).searchParams.get('function')!
      if (name === 'CASH_FLOW') {
        return Promise.resolve({ ok: true, json: async () => {
          controller.abort()
          return payloads[name]
        } })
      }
      return Promise.resolve(new Response(JSON.stringify(payloads[name])))
    })
    vi.stubGlobal('fetch', mock)
    await loadProviderCompany(source, 'REAL', 0, controller.signal)
    expect(mock).toHaveBeenCalledTimes(4)
    expect(localStorage.getItem('pw.research.fundamentalsCache')).toBeNull()
  })

  it('spaces overlapping lookups across all provider requests', async () => {
    vi.useFakeTimers()
    const starts: number[] = []
    const mock = vi.fn((url: string) => {
      starts.push(Date.now())
      const name = new URL(url).searchParams.get('function')!
      return Promise.resolve(new Response(JSON.stringify(payloads[name])))
    })
    vi.stubGlobal('fetch', mock)

    const first = loadProviderCompany(source, 'REAL', 100)
    const second = loadProviderCompany(source, 'REAL', 100)
    await vi.advanceTimersByTimeAsync(1000)
    await Promise.all([first, second])

    expect(mock).toHaveBeenCalledTimes(8)
    for (let index = 1; index < starts.length; index += 1) {
      expect(starts[index] - starts[index - 1]).toBeGreaterThanOrEqual(100)
    }
  })
})
