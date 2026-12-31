import { describe, expect, it } from 'vitest'
import { addMonths, incomeCalendar, previewTrade } from './planning'
import { dividendSummary } from './dividends'
import { defaultPortfolio } from './store'
import { getCompany, UNIVERSE } from './universe'

describe('incomeCalendar', () => {
  it('clamps month ends', () => {
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29')
    expect(addMonths('2024-03-31', -13)).toBe('2023-02-28')
  })

  it('projects a year of payments matching the annual dividend', () => {
    const payer = UNIVERSE.find((company) => company.dividend)!.security.ticker
    const summary = dividendSummary(payer)!
    for (const today of ['2026-09-18', '2026-12-29', '2025-01-01']) {
      const events = incomeCalendar([{ ticker: payer, quantity: 100 }, { ticker: 'REAL', quantity: 1 }], today)
      expect(events).toHaveLength(summary.paymentsPerYear)
      expect(events.every((event) => event.date >= today)).toBe(true)
      const total = events.reduce((sum, event) => sum + event.amount, 0)
      expect(total).toBeCloseTo(summary.annualDividend * 100, 0)
    }
  })

  it('orders events by date, then ticker', () => {
    const events = incomeCalendar(defaultPortfolio().positions, '2026-09-18')
    const keys = events.map((event) => event.key.split('-').slice(1).join('-') + event.ticker)
    expect(keys).toEqual([...keys].sort())
  })

  it('omits dividend estimates for action-affected holdings', () => {
    const payer = UNIVERSE.find((company) => company.dividend)!.security.ticker
    const events = incomeCalendar([{ ticker: payer, quantity: 100 }], '2026-09-18', new Set([payer]))
    expect(events).toEqual([])
  })
})

describe('previewTrade', () => {
  const portfolio = {
    ...defaultPortfolio(),
    positions: defaultPortfolio().positions.filter((position) => position.ticker !== 'VLGR'),
  }

  it('shows the effect of a purchase without changing the total value', () => {
    const result = previewTrade(portfolio, { ticker: 'arcl', side: 'buy', quantity: 10 })
    if ('error' in result) throw new Error(result.error)
    expect(result.after.totalValue).toBeCloseTo(result.before.totalValue, 1)
    expect(result.after.positionWeight).toBeGreaterThan(result.before.positionWeight)
    expect(result.after.cash).toBeCloseTo(portfolio.cash - result.cost, 2)
  })

  it('removes a position that is sold completely and adds a new one', () => {
    const sold = previewTrade(portfolio, { ticker: 'ARCL', side: 'sell', quantity: 320 })
    expect(sold).toMatchObject({ after: { positionWeight: 0 } })
    expect(previewTrade(portfolio, { ticker: 'CNVX', side: 'buy', quantity: 1 })).toMatchObject({ before: { positionWeight: 0 } })
  })

  it('lets sale proceeds reduce a negative cash balance', () => {
    const result = previewTrade({ ...portfolio, cash: -500 }, { ticker: 'ARCL', side: 'sell', quantity: 1 })
    if ('error' in result) throw new Error(result.error)
    expect(result.after.cash).toBeCloseTo(-500 - result.cost, 2)
    expect(result.after.cash).toBeGreaterThan(-500)
  })

  it.each([0, -100])('rejects sale previews with net portfolio value %s', (equity) => {
    const company = getCompany('ARCL')!
    const price = company.prices[company.prices.length - 1].close
    const result = previewTrade({
      ...portfolio,
      positions: [{ ticker: 'ARCL', quantity: 10 }],
      cash: equity - 10 * price,
    }, { ticker: 'ARCL', side: 'sell', quantity: 1 })
    expect(result).toEqual({ error: 'Trade previews require positive net portfolio value for weights and risk estimates.' })
  })

  it('rejects a trade whose currency differs from the account currency', () => {
    expect(previewTrade({ ...portfolio, currency: 'EUR' }, { ticker: 'ARCL', side: 'buy', quantity: 1 }))
      .toEqual({ error: expect.stringContaining('EUR') as string })
  })

  it('rejects previews when the portfolio includes manually priced or unknown holdings', () => {
    const manual = {
      ...portfolio,
      positions: [...portfolio.positions, { ticker: 'OTHR', quantity: 1 }],
      prices: {
        OTHR: { price: 50, currency: 'USD', asOf: '2026-09-18', source: 'Test' },
      },
    }
    expect(previewTrade(manual, { ticker: 'ARCL', side: 'buy', quantity: 1 }))
      .toEqual({ error: expect.stringContaining('OTHR') as string })
  })

  it('rejects previews when a surviving action-affected holding has only a sample price', () => {
    const affected = {
      ...portfolio,
      positions: [{ ticker: 'ARCL', quantity: 2 }],
      transactions: [
        { id: 'buy', date: '2025-06-02', ticker: 'ARCL', type: 'buy' as const, quantity: 1, price: 100 },
        { id: 'split', date: '2025-07-01', ticker: 'ARCL', type: 'split' as const, quantity: 0, price: 0, ratio: 2 },
      ],
    }
    expect(previewTrade(affected, { ticker: 'CNVX', side: 'buy', quantity: 1 }))
      .toEqual({ error: expect.stringContaining('ARCL') as string })
  })

  it.each([
    [{ ticker: 'REAL', side: 'buy', quantity: 1 }, 'sample dataset'],
    [{ ticker: 'ARCL', side: 'buy', quantity: 0 }, 'greater than 0'],
    [{ ticker: 'ARCL', side: 'sell', quantity: 321 }, 'You hold 320'],
    [{ ticker: 'CNVX', side: 'sell', quantity: 1 }, 'You hold 0'],
    [{ ticker: 'ARCL', side: 'buy', quantity: 1e6 }, 'in cash'],
  ] as const)('refuses %o', (trade, message) => {
    expect(previewTrade(portfolio, trade)).toEqual({ error: expect.stringContaining(message) as string })
  })
})
