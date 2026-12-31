import { Fragment, useState } from 'react'
import { downloadCsv, printHtml } from '../download'
import {
  ALL_YEARS,
  buildTaxReport,
  METHOD_LABELS,
  taxReportSections,
  taxReportToCsv,
  taxReportToHtml,
  taxYears,
} from '../taxReport'
import { SelectField } from './fields'
import { DataTable, Panel } from './primitives'
import type { LotMethod } from '../ledger'
import type { Portfolio } from '../types'

/** Realised gains, dividends and open lots, exported like the other reports. */
export function TaxPanel({ portfolio }: { portfolio: Portfolio }) {
  const [method, setMethod] = useState<LotMethod>('fifo')
  const [year, setYear] = useState(ALL_YEARS)
  const [status, setStatus] = useState('')
  const report = buildTaxReport(portfolio, method, year)

  return (
    <Panel
      title="Tax report"
      subtitle="Realised gains, dividends and open lots"
      actions={
        <>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() =>
              setStatus(
                downloadCsv(`tax-report-${year}-${method}.csv`, taxReportToCsv(report))
                  ? 'Tax report exported as CSV'
                  : 'Export is unavailable in this environment',
              )
            }
          >
            Export CSV
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() =>
              setStatus(
                printHtml(taxReportToHtml(report))
                  ? 'Tax report opened for PDF printing'
                  : 'Printing is unavailable in this environment',
              )
            }
          >
            Export PDF
          </button>
        </>
      }
    >
      <div className="filters">
        <SelectField
          label="Cost basis method"
          value={method}
          onChange={setMethod}
          options={[
            { value: 'fifo', label: METHOD_LABELS.fifo },
            { value: 'average', label: METHOD_LABELS.average },
          ]}
        />
        <SelectField
          label="Tax year"
          value={year}
          onChange={setYear}
          options={[
            { value: ALL_YEARS, label: 'All years' },
            ...taxYears(portfolio).map((entry) => ({ value: entry, label: entry })),
          ]}
        />
      </div>
      {status === '' ? null : (
        <p className="status" role="status">
          {status}
        </p>
      )}
      {taxReportSections(report).map((section) => (
        <Fragment key={section.title}>
          <h4>{section.title}</h4>
          {section.columns.length === 1 ? (
            <ul>
              {section.rows.map(([note]) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : (
            <DataTable
              caption={section.title}
              columns={section.columns}
              rows={section.rows.map((cells, index) => ({ key: `${index}-${cells[0]}`, cells }))}
            />
          )}
        </Fragment>
      ))}
    </Panel>
  )
}
