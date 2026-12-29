import { useMemo, useRef, useState } from 'react'
import { newId } from '../../lib/ids'
import {
  applyImport,
  IMPORT_FIELDS,
  IMPORT_PRESETS,
  mappingFits,
  mappingFromPreset,
  MAX_CSV_BYTES,
  parseCsv,
  previewImport,
  unknownCashEffects,
} from '../csvImport'
import { formatNumber, localDate } from '../format'
import { TRANSACTION_LABELS } from '../ledger'
import { loadImportMappings, saveImportMapping } from '../store'
import { InputField, SelectField } from './fields'
import { DataTable, Disclaimer, Panel } from './primitives'
import type { CsvTable, DateFormat, DecimalSeparator, ImportMapping } from '../csvImport'
import type { Portfolio } from '../types'

const ROWS_SHOWN = 200
const NEW_ACCOUNT = 'new'

interface Props {
  portfolio: Portfolio
  onImport: (portfolio: Portfolio, message: string) => void
}

function countText(count: number): string {
  return `${count} ${count === 1 ? 'transaction' : 'transactions'}`
}

/** CSV import: choose a file, map its columns, review the dry run, then apply. */
export function ImportPanel({ portfolio, onImport }: Props) {
  const [table, setTable] = useState<CsvTable | null>(null)
  const [mapping, setMapping] = useState<ImportMapping>({ columns: {}, dateFormat: 'ymd', decimal: '.' })
  const [preset, setPreset] = useState(IMPORT_PRESETS[0])
  const [target, setTarget] = useState('current')
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [moveCash, setMoveCash] = useState(false)
  const [error, setError] = useState('')
  const [accountId] = useState(() => `pf-${newId()}`)
  const [batchId, setBatchId] = useState(() => `imp-${newId()}`)
  const [duplicateSelection, setDuplicateSelection] = useState<{
    table: CsvTable
    mapping: ImportMapping
    accountId: string
  } | null>(null)
  const [previousPortfolioId, setPreviousPortfolioId] = useState(portfolio.id)
  const fileRead = useRef(0)

  if (previousPortfolioId !== portfolio.id) {
    setPreviousPortfolioId(portfolio.id)
    setDuplicateSelection(null)
  }

  async function openFile(file: File | undefined) {
    const read = ++fileRead.current
    setTable(null)
    setError('')
    setDuplicateSelection(null)
    if (!file) return
    if (file.size > MAX_CSV_BYTES) {
      setError('The file is too large. Split it into smaller files.')
      return
    }
    let next: CsvTable
    try {
      next = parseCsv(await file.text())
    } catch (error) {
      if (read === fileRead.current) {
        setError(error instanceof SyntaxError ? error.message : 'The file could not be read.')
      }
      return
    }
    if (read !== fileRead.current) return
    if (next.rows.length === 0) {
      setError('The file has no data rows.')
      return
    }
    const remembered = loadImportMappings()[portfolio.id]
    setMapping(
      mappingFits(remembered, next.headers)
        ? remembered
        : mappingFromPreset(preset, next.headers),
    )
    setTable(next)
  }

  const isNew = target === NEW_ACCOUNT
  const accountCurrency = currency.trim().toUpperCase()
  const newAccount = useMemo<Portfolio>(() => ({
    id: accountId,
    name: '',
    cash: 0,
    benchmark: portfolio.benchmark,
    positions: [],
    transactions: [],
    currency: accountCurrency,
  }), [accountId, accountCurrency, portfolio.benchmark])
  const previewAccount = isNew ? newAccount : portfolio
  const account = isNew ? { ...newAccount, name: name.trim() } : portfolio
  const missing = IMPORT_FIELDS.filter((field) => field.required && !mapping.columns[field.id])
  const includeDuplicates = table !== null && duplicateSelection?.table === table &&
    duplicateSelection.mapping === mapping && duplicateSelection.accountId === account.id
  const today = localDate()
  const preview = useMemo(
    () => table && IMPORT_FIELDS.every((field) => !field.required || mapping.columns[field.id])
      ? previewImport(table, mapping, previewAccount, batchId, today, includeDuplicates)
      : null,
    [table, mapping, previewAccount, batchId, today, includeDuplicates],
  )
  const cashUnknown = preview && moveCash ? unknownCashEffects(account, preview.added) : 0
  const accountReady = account.name !== '' && (!isNew || /^[A-Z]{3}$/.test(currency.trim().toUpperCase()))

  return (
    <Panel
      title="Import transactions"
      subtitle="Read a broker CSV in this browser. Nothing is uploaded, and nothing changes until you confirm."
    >
      <div className="filters">
        <label>
          CSV file
          <input
            type="file"
            accept=".csv,text/csv,text/plain"
            onChange={(event) => void openFile(event.target.files?.[0])}
          />
        </label>
        <SelectField
          label="Import into"
          value={target}
          onChange={(value) => {
            setDuplicateSelection(null)
            setTarget(value)
          }}
          options={[
            { value: 'current', label: portfolio.name },
            { value: NEW_ACCOUNT, label: 'A new account' },
          ]}
        />
        {isNew ? (
          <>
            <InputField label="Account name" value={name} onChange={setName} />
            <InputField label="Account currency" value={currency} onChange={setCurrency} />
          </>
        ) : null}
      </div>
      {error === '' ? null : (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {table === null ? null : (
        <>
          <div className="filters">
            <SelectField
              label="File layout"
              value={preset.id}
              onChange={(id) => {
                for (const selected of IMPORT_PRESETS.filter((entry) => entry.id === id)) {
                  setPreset(selected)
                  setMapping(mappingFromPreset(selected, table.headers))
                }
              }}
              options={IMPORT_PRESETS.map((entry) => ({ value: entry.id, label: entry.label }))}
            />
            <SelectField<DateFormat>
              label="Date format"
              value={mapping.dateFormat}
              onChange={(dateFormat) => setMapping({ ...mapping, dateFormat })}
              options={[
                { value: 'ymd', label: '2024-12-31' },
                { value: 'mdy', label: '12/31/2024' },
                { value: 'dmy', label: '31/12/2024' },
              ]}
            />
            <SelectField<DecimalSeparator>
              label="Decimal separator"
              value={mapping.decimal}
              onChange={(decimal) => setMapping({ ...mapping, decimal })}
              options={[
                { value: '.', label: 'Point (1,234.50)' },
                { value: ',', label: 'Comma (1.234,50)' },
              ]}
            />
            {IMPORT_FIELDS.map((field) => (
              <SelectField
                key={field.id}
                label={`${field.label} column${field.required ? ' (required)' : ''}`}
                value={mapping.columns[field.id] ?? ''}
                onChange={(column) =>
                  setMapping({ ...mapping, columns: { ...mapping.columns, [field.id]: column || undefined } })
                }
                options={[
                  { value: '', label: 'Not in the file' },
                  ...[...new Set(table.headers)].map((header) => ({ value: header, label: header })),
                ]}
              />
            ))}
          </div>
          {missing.length > 0 ? (
            <p className="empty">Choose a column for: {missing.map((field) => field.label).join(', ')}.</p>
          ) : null}
        </>
      )}
      {preview === null ? null : (
        <>
          <p>
            <strong>
              {preview.rows.filter((row) => row.status === 'new').length} new, {preview.duplicates} already recorded, {preview.errors} with errors.
            </strong>{' '}
            Rows with errors are skipped.
          </p>
          {preview.duplicates > 0 ? (
            <>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={includeDuplicates}
                  onChange={(event) => setDuplicateSelection(
                    event.target.checked && table ? { table, mapping, accountId: account.id } : null,
                  )}
                />
                Include rows matching recorded transactions (may create duplicates)
              </label>
              <p>{countText(preview.added.length)} selected for import.</p>
            </>
          ) : null}
          {preview.warnings.length > 0 ? (
            <ul className="missing">
              {preview.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          <DataTable
            caption="Import preview"
            columns={['Line', 'Status', 'Date', 'Type', 'Ticker', 'Quantity', 'Price', 'Details']}
            rows={[...preview.rows]
              .sort((a, b) => Number(b.status === 'error') - Number(a.status === 'error'))
              .slice(0, ROWS_SHOWN)
              .map(({ line, status, message, transaction }) => ({
                key: String(line),
                cells: [
                  String(line),
                  status,
                  ...(transaction
                    ? [
                        transaction.date,
                        TRANSACTION_LABELS[transaction.type],
                        transaction.ticker,
                        formatNumber(transaction.quantity, 4),
                        formatNumber(transaction.price),
                      ]
                    : ['', '', '', '', '']),
                  message,
                ],
              }))}
          />
          {preview.rows.length > ROWS_SHOWN ? (
            <p className="empty">
              Showing {ROWS_SHOWN} of {preview.rows.length} rows, errors first.
            </p>
          ) : null}
          <div className="filters__row">
            <label className="checkbox">
              <input type="checkbox" checked={moveCash} onChange={(event) => setMoveCash(event.target.checked)} />
              Also update the account’s cash balance
            </label>
            <button
              type="button"
              className="btn btn--sm"
              disabled={preview.added.length === 0 || !accountReady || cashUnknown > 0}
              onClick={() => {
                saveImportMapping(account.id, mapping)
                onImport(
                  applyImport(account, preview.added, moveCash),
                  `${countText(preview.added.length)} imported into ${account.name}.`,
                )
                setDuplicateSelection(null)
                setBatchId(`imp-${newId()}`)
              }}
            >
              Import {countText(preview.added.length)}
            </button>
          </div>
          {cashUnknown > 0 ? (
            <p className="form-error" role="alert">
              {countText(cashUnknown)} without an exchange rate, so the cash balance cannot be updated. Map an exchange
              rate column, or untick the cash option.
            </p>
          ) : null}
          {accountReady ? null : (
            <p className="empty">Enter an account name and a three-letter currency code to continue.</p>
          )}
        </>
      )}
      <Disclaimer>
        The broker layouts follow commonly published column names. Export formats change, so check the preview before you
        import. The column mapping is remembered for each account.
      </Disclaimer>
    </Panel>
  )
}
