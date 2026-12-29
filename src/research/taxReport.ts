import { roundTo } from '../lib/numbers'
import { escapeHtml, toCsv } from './reports'
import { baseCurrency, openingBalances, replayLedger, unreconciledTickers } from './ledger'
import type { DividendReceipt, Lot, LotMethod, RealisedGain } from './ledger'
import type { Portfolio } from './types'

/** Capital-gains and dividend report over the transaction ledger. */

export interface TaxReport {
  account: string
  method: LotMethod
  currency: string
  year: string
  realised: RealisedGain[]
  dividends: DividendReceipt[]
  lots: Lot[]
  totals: {
    proceeds: number
    cost: number
    gain: number
    dividendsGross: number
    dividendsWithheld: number
  }
  /** Disposals left out of the totals because a cost or rate is missing. */
  incompleteDisposals: number
  incompleteDividends: number
  issues: string[]
}

export const METHOD_LABELS: Record<LotMethod, string> = {
  fifo: 'FIFO (first in, first out)',
  average: 'Average cost',
}

export const ALL_YEARS = 'all'

function sum(values: number[]): number {
  return roundTo(values.reduce((total, value) => total + value, 0))
}

/** Calendar years with a disposal or dividend, newest first. */
export function taxYears(portfolio: Portfolio): string[] {
  const years = portfolio.transactions
    .filter((transaction) => transaction.type === 'sell' || transaction.type === 'dividend')
    .map((transaction) => transaction.date.slice(0, 4))
  return [...new Set(years)].sort().reverse()
}

export function buildTaxReport(portfolio: Portfolio, method: LotMethod, year = ALL_YEARS): TaxReport {
  const currency = baseCurrency(portfolio)
  const ledger = replayLedger(portfolio.transactions, {
    method,
    base: currency,
    openings: openingBalances(portfolio),
  })
  const unreconciled = unreconciledTickers(portfolio, ledger.lots)
  const inYear = (date: string) => year === ALL_YEARS || date.startsWith(year)
  const realised = ledger.realised.filter((entry) => inYear(entry.disposed))
  const dividends = ledger.dividends.filter((entry) => inYear(entry.date))
  const complete = realised.filter((entry) => entry.gain !== null)
  const received = dividends.filter((entry) => entry.net !== null)
  return {
    account: portfolio.name,
    method,
    currency,
    year,
    realised,
    dividends,
    lots: ledger.lots,
    totals: {
      proceeds: sum(complete.map((entry) => Number(entry.proceeds))),
      cost: sum(complete.map((entry) => Number(entry.cost))),
      gain: sum(complete.map((entry) => Number(entry.gain))),
      dividendsGross: sum(received.map((entry) => Number(entry.gross))),
      dividendsWithheld: sum(received.map((entry) => Number(entry.withheld))),
    },
    incompleteDisposals: realised.length - complete.length,
    incompleteDividends: dividends.length - received.length,
    issues: [
      ...ledger.issues,
      ...unreconciled.map(
        (ticker) => `${ticker}: the position does not match the recorded transactions, so its open lots may be wrong.`,
      ),
    ],
  }
}

const NOT_KNOWN = 'Not available'

function amount(value: number | null): string {
  return value === null ? NOT_KNOWN : value.toFixed(2)
}

/** Shown on screen and in both exports, so the limits travel with the numbers. */
export const TAX_NOTES = [
  'Trade fees are added to cost and deducted from proceeds. Currency amounts use the rate recorded on each transaction.',
  'Not modelled: wash-sale and superficial-loss rules, short sales, holding-period rates, and cash received in mergers. Check the figures with a tax adviser.',
]

type Section = { title: string; columns: string[]; rows: string[][] }

/** The report as plain tables, shared by the screen, CSV and PDF versions. */
export function taxReportSections(report: TaxReport): Section[] {
  return [
    {
      title: 'Summary',
      columns: ['Item', 'Value'],
      rows: [
        ['Account', report.account],
        ['Period', report.year === ALL_YEARS ? 'All years' : report.year],
        ['Cost basis method', METHOD_LABELS[report.method]],
        ['Currency', report.currency],
        ['Proceeds', amount(report.totals.proceeds)],
        ['Cost basis', amount(report.totals.cost)],
        ['Realised gain', amount(report.totals.gain)],
        ['Gross dividends', amount(report.totals.dividendsGross)],
        ['Tax withheld on dividends', amount(report.totals.dividendsWithheld)],
        ['Disposals excluded (missing data)', String(report.incompleteDisposals)],
        ['Dividends excluded (missing data)', String(report.incompleteDividends)],
      ],
    },
    {
      title: 'Realised gains',
      columns: ['Security', 'Acquired', 'Disposed', 'Shares', 'Proceeds', 'Cost basis', 'Gain'],
      rows: report.realised.map((entry) => [
        entry.ticker,
        entry.acquired ?? (report.method === 'average' && entry.cost !== null ? 'Pooled' : NOT_KNOWN),
        entry.disposed,
        String(roundTo(entry.quantity, 6)),
        amount(entry.proceeds),
        amount(entry.cost),
        amount(entry.gain),
      ]),
    },
    {
      title: 'Dividends received',
      columns: ['Security', 'Date', 'Gross', 'Withheld', 'Net'],
      rows: report.dividends.map((entry) => [
        entry.ticker,
        entry.date,
        amount(entry.gross),
        amount(entry.withheld),
        amount(entry.net),
      ]),
    },
    {
      title: 'Open lots (all recorded activity)',
      columns: ['Security', 'Acquired', 'Shares', 'Cost basis'],
      rows: report.lots.map((lot) => [
        lot.ticker,
        lot.acquired ?? (report.method === 'average' && lot.cost !== null ? 'Pooled' : NOT_KNOWN),
        String(roundTo(lot.quantity, 6)),
        amount(lot.cost === null ? null : roundTo(lot.cost)),
      ]),
    },
    {
      title: 'Notes',
      columns: ['Note'],
      rows: [...report.issues, ...TAX_NOTES].map((note) => [note]),
    },
  ]
}

export function taxReportToCsv(report: TaxReport): string {
  return toCsv(
    taxReportSections(report).flatMap((section) => [[section.title], section.columns, ...section.rows, []]),
  )
}

/** Print-ready HTML, turned into a PDF by the browser like the other reports. */
export function taxReportToHtml(report: TaxReport): string {
  const cells = (tag: string, row: string[]) =>
    `<tr>${row.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`
  const sections = taxReportSections(report).map(
    (section) =>
      `<h2>${escapeHtml(section.title)}</h2><table>${cells('th', section.columns)}${section.rows.map((row) => cells('td', row)).join('')}</table>`,
  )
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<title>Tax report · ${escapeHtml(report.account)}</title>`,
    '<style>body{font-family:system-ui,sans-serif;margin:32px;color:#0f172a}',
    'table{border-collapse:collapse;width:100%;margin-bottom:24px}th,td{border:1px solid #cbd5f5;padding:6px 10px;text-align:left;font-size:12px}',
    'th{background:#eef2ff}</style></head><body>',
    `<h1>Tax report · ${escapeHtml(report.account)}</h1>`,
    ...sections,
    '</body></html>',
  ].join('')
}
