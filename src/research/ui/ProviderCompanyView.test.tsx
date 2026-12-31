import { afterEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProviderCompanyView } from './ProviderCompanyView'
import { ResearchWorkspace } from './ResearchWorkspace'
import { loadProviderCompany } from '../fundamentalsProviders'
import type { MetricSection, MetricUnit, ProviderCompany, ProviderMetric } from '../fundamentalsProviders'

vi.mock('../fundamentalsProviders', async (original) => ({
  ...(await original<typeof import('../fundamentalsProviders')>()),
  loadProviderCompany: vi.fn(),
}))

const source = { provider: 'alphavantage', label: 'Alpha Vantage', apiKey: 'k' } as const

const metric = (label: string, section: MetricSection, unit: MetricUnit, value: number | string | null): ProviderMetric => ({
  id: label,
  label,
  section,
  unit,
  data: {
    value,
    provenance: {
      provider: 'Alpha Vantage', source: 'Company overview', asOf: '2026-06-30',
      retrievedAt: '2026-09-18T10:20:30.000Z', currency: 'USD', fiscalPeriod: 'FY2025',
    },
  } as ProviderMetric['data'],
})

const company: ProviderCompany = {
  symbol: 'REAL', name: 'Real Corp', exchange: 'NYSE', currency: 'USD',
  metrics: [
    metric('Revenue', 'financials', 'millions', 1000),
    metric('Net margin', 'financials', 'percent', 12.3),
    metric('EPS', 'financials', 'per-share', 2.5),
    metric('ROE', 'financials', 'percent', null),
    metric('P/E', 'valuation', 'number', 15),
    metric('Ex-dividend date', 'dividends', 'date', '2026-08-01'),
  ],
  dcf: null,
  dcfMissing: ['Operating income'],
  problems: [],
}

const dcf = (valuePerShare: number | null) =>
  ({
    assumptions: { wacc: 0.09, revenueGrowth: [0.05], terminalGrowth: 0.02, operatingMargin: 0.2, taxRate: 0.2 },
    result: { valuePerShare },
  }) as unknown as ProviderCompany['dcf']

afterEach(() => {
  vi.unstubAllEnvs()
  vi.mocked(loadProviderCompany).mockReset()
})

it('shows sourced, timestamped values and never fills a gap', async () => {
  vi.mocked(loadProviderCompany).mockResolvedValue(company)
  render(<ProviderCompanyView symbol="REAL" source={source} />)
  expect(screen.getByRole('status')).toHaveTextContent('Loading REAL')
  expect(await screen.findByText('Real Corp (REAL)')).toBeInTheDocument()
  expect(screen.getByRole('row', { name: /^ROE/ })).toHaveTextContent('Not available')
  expect(screen.getByRole('row', { name: /^EPS/ })).toHaveTextContent('2.50 USD')
  expect(screen.getByRole('row', { name: /^Revenue/ })).toHaveTextContent('Alpha Vantage, Company overview2026-06-302026-09-18 10:20 UTC')
  await userEvent.click(screen.getByRole('tab', { name: 'Dividends' }))
  expect(screen.getByText('2026-08-01')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('tab', { name: 'Valuation' }))
  expect(screen.getByRole('row', { name: /^P\/E/ })).toHaveTextContent('15.00')
  expect(screen.getByText(/Operating income/)).toBeInTheDocument()
})

it('retries after a problem and shows the calculated value', async () => {
  vi.mocked(loadProviderCompany)
    .mockResolvedValueOnce({ ...company, name: null, problems: ['Cash flow: rate limit'], dcf: dcf(null) })
    .mockResolvedValueOnce({ ...company, dcf: dcf(42) })
  render(<ProviderCompanyView symbol="REAL" source={source} />)
  expect(await screen.findByText(/rate limit/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('tab', { name: 'Valuation' }))
  expect(screen.getByText('Implied value per share').parentElement).toHaveTextContent('Not available')
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('42.00 USD')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('ignores a result that arrives after leaving the page', async () => {
  let finish: (value: ProviderCompany) => void = () => {}
  vi.mocked(loadProviderCompany).mockReturnValue(new Promise((resolve) => (finish = resolve)))
  const { unmount } = render(<ProviderCompanyView symbol="REAL" source={source} />)
  const call = vi.mocked(loadProviderCompany).mock.calls[0]
  const signal = call[3] as AbortSignal
  unmount()
  expect(signal.aborted).toBe(true)
  finish(company)
  await Promise.resolve()
  expect(screen.queryByText('Real Corp (REAL)')).toBeNull()
})

it('handles an aborted lookup when leaving the page', async () => {
  let rejectLookup: (reason: unknown) => void = () => {}
  vi.mocked(loadProviderCompany).mockReturnValue(new Promise((_resolve, reject) => { rejectLookup = reject }))
  const { unmount } = render(<ProviderCompanyView symbol="REAL" source={source} />)
  unmount()
  rejectLookup(new DOMException('Aborted', 'AbortError'))
  await Promise.resolve()
  await Promise.resolve()
  expect(screen.queryByText('Real Corp (REAL)')).toBeNull()
})

it('looks up a real ticker from the global search', async () => {
  vi.stubEnv('VITE_FUNDAMENTALS_PROVIDER', 'alphavantage')
  vi.stubEnv('VITE_FUNDAMENTALS_API_KEY', 'k')
  vi.mocked(loadProviderCompany).mockResolvedValue(company)
  render(<ResearchWorkspace alertsSlot={null} onRestored={vi.fn()} />)
  await userEvent.type(screen.getByLabelText('Search companies, tickers or exchanges'), 'real')
  await userEvent.click(screen.getByRole('button', { name: 'Look up REAL with Alpha Vantage' }))
  expect(await screen.findByText('Real Corp (REAL)')).toBeInTheDocument()
})
