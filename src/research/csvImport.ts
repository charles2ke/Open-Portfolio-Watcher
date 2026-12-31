import { normalizeSymbol } from '../lib/market'
import { localDate } from './format'
import {
  baseCurrency,
  cashEffect,
  isCorporateAction,
  isIsoDate,
  openingBalances,
  replayBasis,
  recordTransactions,
  replayLedger,
  transactionCurrency,
  transactionRate,
  validateTransaction,
  withLinkedTickers,
} from './ledger'
import { getCompany } from './universe'
import type { Portfolio, Transaction, TransactionType } from './types'

/** Broker CSV import: parsing, column mapping, dry run and duplicate detection. */

export const MAX_CSV_BYTES = 5 * 1024 * 1024

export type DateFormat = 'ymd' | 'mdy' | 'dmy'
export type DecimalSeparator = '.' | ','

export type ImportField =
  | 'date'
  | 'type'
  | 'ticker'
  | 'quantity'
  | 'price'
  | 'amount'
  | 'fee'
  | 'currency'
  | 'fxRate'
  | 'ratio'
  | 'newTicker'
  | 'costShare'

export interface ImportMapping {
  columns: Partial<Record<ImportField, string>>
  dateFormat: DateFormat
  decimal: DecimalSeparator
}

export const IMPORT_FIELDS: { id: ImportField; label: string; required: boolean }[] = [
  { id: 'date', label: 'Date', required: true },
  { id: 'type', label: 'Type', required: true },
  { id: 'ticker', label: 'Ticker', required: false },
  { id: 'quantity', label: 'Quantity', required: false },
  { id: 'price', label: 'Price', required: false },
  { id: 'amount', label: 'Total amount (dividends and cash)', required: false },
  { id: 'fee', label: 'Fee or tax withheld', required: false },
  { id: 'currency', label: 'Currency', required: false },
  { id: 'fxRate', label: 'Exchange rate to account currency', required: false },
  { id: 'ratio', label: 'Split or exchange ratio', required: false },
  { id: 'newTicker', label: 'New ticker', required: false },
  { id: 'costShare', label: 'Spin-off cost share (%)', required: false },
]

export interface ImportPreset {
  id: string
  label: string
  dateFormat: DateFormat
  /** Accepted column names per field, compared without case or punctuation. */
  columns: Partial<Record<ImportField, string[]>>
}

const GENERIC_COLUMNS: Record<ImportField, string[]> = {
  date: ['date', 'tradedate', 'transactiondate', 'activitydate'],
  type: ['type', 'action', 'transactiontype', 'activitytype', 'side'],
  ticker: ['ticker', 'symbol', 'code', 'instrument'],
  quantity: ['quantity', 'shares', 'units', 'qty'],
  price: ['price', 'unitprice', 'shareprice', 'pricepershare'],
  amount: ['amount', 'total', 'value'],
  fee: ['fee', 'fees', 'commission', 'feescomm'],
  currency: ['currency', 'tradecurrency'],
  fxRate: ['fxrate', 'exchangerate'],
  ratio: ['ratio', 'splitratio'],
  newTicker: ['newticker', 'newsymbol'],
  costShare: ['costshare', 'costbasisshare', 'costbasisallocated'],
}

export const IMPORT_PRESETS: ImportPreset[] = [
  { id: 'generic', label: 'Generic CSV', dateFormat: 'ymd', columns: GENERIC_COLUMNS },
  {
    id: 'ghostfolio',
    label: 'Ghostfolio-style activities',
    dateFormat: 'ymd',
    columns: {
      date: ['date'],
      type: ['action', 'type'],
      ticker: ['code', 'symbol'],
      quantity: ['quantity'],
      price: ['price', 'unitprice'],
      fee: ['fee'],
      currency: ['currency'],
    },
  },
  {
    id: 'wealthfolio',
    label: 'Wealthfolio-style activities',
    dateFormat: 'ymd',
    columns: {
      date: ['date'],
      type: ['activitytype'],
      ticker: ['symbol'],
      quantity: ['quantity'],
      price: ['unitprice'],
      amount: ['amount'],
      fee: ['fee'],
      currency: ['currency'],
    },
  },
  {
    id: 'us-broker',
    label: 'US broker history (Action, Symbol, Fees & Comm)',
    dateFormat: 'mdy',
    columns: {
      date: ['date', 'rundate', 'tradedate'],
      type: ['action'],
      ticker: ['symbol'],
      quantity: ['quantity'],
      price: ['price'],
      amount: ['amount'],
      fee: ['feescomm', 'commission', 'fees'],
    },
  },
]

export interface CsvTable {
  headers: string[]
  rows: { line: number; cells: string[] }[]
}

function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ',': 0, ';': 0, '\t': 0 }
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') index += 1
      else if (char === '"') quoted = false
    } else if (char === '"' && cell.trim() === '') {
      cell = ''
      quoted = true
    } else if (char in counts) {
      counts[char] += 1
      cell = ''
    } else if (char === '\n') break
    else cell += char
  }
  return [',', ';', '\t'].reduce((best, candidate) =>
    counts[candidate] > counts[best] ? candidate : best,
  )
}

/** Parses delimited text with quoted fields; `line` is the row's first source line. */
export function parseCsv(input: string): CsvTable {
  const text = input.replace(/^\uFEFF/, '').trimStart()
  const delimiter = detectDelimiter(text)
  const rows: CsvTable['rows'] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let startLine = 1
  let quoteStartLine = 1
  const endRow = () => {
    cells.push(cell.trim())
    if (cells.some((value) => value !== '')) rows.push({ line: startLine, cells })
    cells = []
    cell = ''
  }
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\n') line += 1
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else quoted = false
    } else if (char === '"' && cell.trim() === '') {
      cell = ''
      quoted = true
      quoteStartLine = line
    } else if (char === delimiter) {
      cells.push(cell.trim())
      cell = ''
    } else if (char === '\n') {
      endRow()
      startLine = line
    } else cell += char
  }
  if (quoted) throw new SyntaxError(`Unterminated quoted field starting on line ${quoteStartLine}.`)
  endRow()
  return { headers: rows[0]?.cells ?? [], rows: rows.slice(1) }
}

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Matches a preset's column names against the file; unmatched fields stay unmapped. */
export function mappingFromPreset(preset: ImportPreset, headers: string[]): ImportMapping {
  const columns: ImportMapping['columns'] = {}
  for (const { id } of IMPORT_FIELDS) {
    const match = headers.find((header) => preset.columns[id]?.includes(normalizeHeader(header)))
    if (match !== undefined) columns[id] = match
  }
  return { columns, dateFormat: preset.dateFormat, decimal: '.' }
}

/** A remembered mapping applies only when the file still has all its columns. */
export function mappingFits(mapping: ImportMapping | undefined, headers: string[]): mapping is ImportMapping {
  return mapping !== undefined && Object.values(mapping.columns).every((column) => headers.includes(column))
}

/** Strict number parsing: anything ambiguous is `null`, never a guess. */
export function parseNumber(raw: string, decimal: DecimalSeparator): number | null {
  const negative = /^\(.*\)$/.test(raw.trim())
  let text = raw.trim().replace(/^\(|\)$/g, '').replace(/[\s$€£]/g, '')
  text = decimal === ',' ? text.replaceAll('.', '#').replaceAll(',', '.').replaceAll('#', ',') : text
  if (!/^[+-]?(\d+|\d{1,3}(,\d{3})+)?(\.\d+)?$/.test(text) || !/\d/.test(text)) return null
  const value = Number(text.replaceAll(',', ''))
  if (!Number.isFinite(value)) return null
  return negative ? -value : value
}

/** Converts a broker date to `YYYY-MM-DD`; any time after the date is ignored. */
export function parseDate(raw: string, format: DateFormat): string | null {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(raw)
  const local = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/.exec(raw)
  let parts: string[]
  if (format === 'ymd') {
    if (!iso) return null
    parts = [iso[1], iso[2], iso[3]]
  } else {
    if (!local) return null
    parts = format === 'mdy' ? [local[3], local[1], local[2]] : [local[3], local[2], local[1]]
  }
  const value = parts.map((part) => part.padStart(2, '0')).join('-')
  return isIsoDate(value) ? value : null
}

/** Reads "4:1", "3/2", "2 for 1" or a plain number as new shares per old share. */
export function parseRatio(raw: string, decimal: DecimalSeparator): number | null {
  const parts = raw.split(/:|\/|\bfor\b/i).map((part) => parseNumber(part, decimal))
  const [next, held = 1] = parts
  return parts.length <= 2 && next && held ? next / held : null
}

const TYPE_PATTERNS: [RegExp, TransactionType][] = [
  [/^(stock |reverse |forward )?split$/, 'split'],
  [/^(ticker|symbol|name)[ -]change$/, 'ticker-change'],
  [/^(stock )?merger$/, 'merger'],
  [/^spin[ -]?off$/, 'spin-off'],
  [/^(buy|bought|purchase|you bought|reinvest shares|b)$/, 'buy'],
  [/^(sell|sold|sale|you sold|s)$/, 'sell'],
  [/^((cash|qualified|non-qualified|ordinary) )?(dividend|div)( received)?$/, 'dividend'],
  [/^(deposit|cash deposit|transfer in|contribution)$/, 'deposit'],
  [/^(withdrawal|withdraw|cash withdrawal|transfer out)$/, 'withdrawal'],
]

export function parseType(raw: string): TransactionType | null {
  const text = raw.trim().toLowerCase().replaceAll('_', ' ')
  return TYPE_PATTERNS.find(([pattern]) => pattern.test(text))?.[1] ?? null
}

export interface ImportRow {
  line: number
  status: 'new' | 'duplicate' | 'error'
  message: string
  transaction: Transaction | null
}

export interface ImportPreview {
  rows: ImportRow[]
  added: Transaction[]
  duplicates: number
  errors: number
  warnings: string[]
}

type RowResult = { transaction: Transaction } | { error: string }

function readRow(
  row: CsvTable['rows'][number],
  headers: string[],
  mapping: ImportMapping,
  id: string,
  today: string,
): RowResult {
  const text = (field: ImportField) => {
    const column = mapping.columns[field]
    return column === undefined ? '' : (row.cells[headers.indexOf(column)] ?? '')
  }
  const rawType = text('type')
  const normalizedType = rawType.trim().toLowerCase().replaceAll('_', ' ')
  if (/\btransfer\b/i.test(normalizedType)) {
    return { error: 'Unsupported transfer. Ambiguous cash or asset movement.' }
  }
  const type = parseType(rawType)
  if (!type) return { error: `Unrecognised type “${text('type')}”.` }
  const date = parseDate(text('date'), mapping.dateFormat)
  if (!date) return { error: `“${text('date')}” is not a valid date in the selected format.` }
  if (date > today) return { error: `“${text('date')}” is in the future. Enter today or an earlier date.` }

  const numbers: Partial<Record<ImportField, number>> = {}
  for (const field of ['quantity', 'price', 'amount', 'fee', 'fxRate'] as const) {
    if (text(field) === '') continue
    const value = parseNumber(text(field), mapping.decimal)
    if (value === null) return { error: `“${text(field)}” is not a valid number for ${field}.` }
    // Brokers often export charges as negative amounts.
    numbers[field] = field === 'fee' ? Math.abs(value) : value
  }
  const isTrade = type === 'buy' || type === 'sell'
  const isCash = type === 'deposit' || type === 'withdrawal'
  let { quantity = 0, price = 0 } = numbers
  if (isTrade && numbers.price === undefined) return { error: 'The price is missing.' }
  if (!isTrade && numbers.amount !== undefined) {
    quantity = 1
    price = numbers.amount
  } else if (isCash && numbers.amount === undefined && numbers.price === undefined && numbers.quantity === undefined) {
    return { error: 'The cash amount is missing.' }
  } else if (isCash && numbers.price === undefined) {
    price = quantity
    quantity = 1
  } else if (type === 'dividend' && numbers.price === undefined) {
    return { error: 'The dividend amount is missing.' }
  }
  // A sale or withdrawal is commonly exported as a negative; anywhere else a
  // minus sign means the row cancels an earlier one.
  if (type === 'sell') quantity = Math.abs(quantity)
  if (type === 'withdrawal') {
    quantity = Math.abs(quantity)
    price = Math.abs(price)
  }
  if (!isCorporateAction(type) && (quantity < 0 || price < 0)) {
    return { error: 'The negative value looks like a reversal. Remove this row and the one it cancels from the file.' }
  }
  if (isCash && price <= 0) return { error: 'The cash amount must be greater than 0.' }
  if (isTrade && numbers.amount !== undefined) {
    const gross = quantity * price
    const fee = numbers.fee ?? 0
    if (type === 'sell' && numbers.amount < 0 && gross - fee >= 0) {
      return { error: 'The sell amount looks like a reversal. Use positive net proceeds or a negative amount only when fees exceed the sale value.' }
    }
    // Allow for the broker rounding the total, the unit price and fractional quantities.
    const places = (field: ImportField) => text(field).split(mapping.decimal)[1]?.replace(/\D/g, '').length ?? 0
    const tolerance = 0.01 + quantity * 0.5 * 10 ** -Math.max(2, places('price')) +
      (places('quantity') > 0 ? price * 0.5 * 10 ** -Math.max(3, places('quantity')) : 0)
    const agrees = (value: number, expected: number) => Math.abs(value - expected) <= tolerance
    const total = Math.abs(numbers.amount)
    if (!agrees(total, gross) && !(type === 'buy' ? agrees(total, gross + fee) : agrees(numbers.amount, gross - fee))) {
      return {
        error: `The total amount “${text('amount')}” does not match the quantity, price and fee. Correct the row, or leave the total amount column unmapped if it is in another currency.`,
      }
    }
  }
  const transaction: Transaction = {
    id,
    date,
    ticker: isCash ? '' : normalizeSymbol(text('ticker')),
    type,
    quantity,
    price,
  }
  if (numbers.fee) transaction.fee = numbers.fee
  if (text('currency') !== '') transaction.currency = text('currency').toUpperCase()
  if (numbers.fxRate !== undefined) transaction.fxRate = numbers.fxRate
  if (isCorporateAction(type)) {
    transaction.quantity = 0
    transaction.price = 0
    const ratio = parseRatio(text('ratio'), mapping.decimal)
    if (ratio !== null) transaction.ratio = ratio
    if (text('newTicker') !== '') transaction.newTicker = normalizeSymbol(text('newTicker'))
    if (type === 'spin-off' && text('costShare') !== '') {
      const costShare = parseNumber(text('costShare'), mapping.decimal)
      if (costShare === null) return { error: `“${text('costShare')}” is not a valid number for costShare.` }
      if (costShare < 0 || costShare > 100) {
        return { error: 'The cost share must be from 0 to 100%.' }
      }
      transaction.costShare = costShare / 100
    }
  }
  const problem = validateTransaction(transaction)
  return problem === null ? { transaction } : { error: problem }
}

function fingerprint(transaction: Transaction, base: string): string {
  return JSON.stringify([
    transaction.date,
    transaction.type,
    transaction.ticker,
    transaction.quantity,
    transaction.price,
    transaction.fee ?? 0,
    transactionCurrency(transaction, base),
    transactionRate(transaction, base),
    transaction.type === 'ticker-change' ? null : transaction.ratio ?? null,
    transaction.newTicker ?? null,
    transaction.costShare ?? null,
  ])
}

/**
 * Dry run. A row is a duplicate when the account already holds an identical
 * transaction; two identical fills in one file count as two transactions, so
 * they are only skipped once both are already recorded. Matching rows can
 * optionally be included when they represent separate fills.
 */
export function previewImport(
  table: CsvTable,
  mapping: ImportMapping,
  portfolio: Portfolio,
  idPrefix: string,
  today = localDate(),
  includeDuplicates = false,
): ImportPreview {
  const base = baseCurrency(portfolio)
  const recorded = new Map<string, number>()
  for (const transaction of portfolio.transactions) {
    const key = fingerprint(transaction, base)
    recorded.set(key, (recorded.get(key) ?? 0) + 1)
  }
  const rows = table.rows.map((row): ImportRow => {
    if (row.cells.length > table.headers.length) {
      return {
        line: row.line,
        status: 'error',
        message: `This row has ${row.cells.length} fields, but the header has ${table.headers.length}.`,
        transaction: null,
      }
    }
    const result = readRow(row, table.headers, mapping, `${idPrefix}-${row.line}`, today)
    if ('error' in result) return { line: row.line, status: 'error', message: result.error, transaction: null }
    const key = fingerprint(result.transaction, base)
    const remaining = recorded.get(key) ?? 0
    if (remaining > 0) {
      recorded.set(key, remaining - 1)
      return {
        line: row.line,
        status: 'duplicate',
        message: includeDuplicates ? 'Matches a recorded transaction; included.' : 'Matches a recorded transaction; skipped.',
        transaction: result.transaction,
      }
    }
    return { line: row.line, status: 'new', message: 'Ready to import.', transaction: result.transaction }
  })
  const importable = (row: ImportRow) =>
    (row.status === 'new' || (includeDuplicates && row.status === 'duplicate')) && row.transaction
      ? [row.transaction]
      : []
  const oversold = oversoldTickers(portfolio, rows.flatMap(importable))
  const checked = rows.map((row): ImportRow => {
    const [transaction] = importable(row)
    if (!transaction || !(transaction.type === 'buy' || transaction.type === 'sell' || isCorporateAction(transaction.type))) {
      return row
    }
    if (!oversold.has(transaction.ticker) && !oversold.has(transaction.newTicker ?? '')) return row
    return {
      line: row.line,
      status: 'error',
      message: `Not imported: ${transaction.ticker} would have more shares sold than were held. Add the earlier purchases or the opening position first. Short sales are not supported.`,
      transaction: null,
    }
  })
  const added = checked.flatMap(importable)
  return {
    rows: checked,
    added,
    duplicates: checked.filter((row) => row.status === 'duplicate').length,
    errors: checked.filter((row) => row.status === 'error').length,
    warnings: importWarnings(added, portfolio),
  }
}

/** Securities, with any linked by corporate actions, that the new rows would leave shorter of shares. */
export function oversoldTickers(portfolio: Portfolio, added: Transaction[]): Set<string> {
  const { history, from } = replayBasis(portfolio)
  const shortfalls = (transactions: Transaction[]) => {
    const found = new Map<string, number>()
    replayLedger(transactions, { method: 'fifo', base: '', openings: from, shortfalls: found })
    return found
  }
  const before = shortfalls(history)
  const worse = [...shortfalls([...history, ...added])]
    .filter(([ticker, quantity]) => quantity - (before.get(ticker) ?? 0) > 1e-6)
    .map(([ticker]) => ticker)
  return withLinkedTickers(new Set(worse), [...portfolio.transactions, ...added])
}

function importWarnings(added: Transaction[], portfolio: Portfolio): string[] {
  const base = baseCurrency(portfolio)
  const warnings: string[] = []
  const tickers = [...new Set(added.map((transaction) => transaction.ticker).filter((ticker) => ticker !== ''))]
  const samples = tickers.filter((ticker) => getCompany(ticker))
  if (samples.length > 0) {
    warnings.push(
      `${samples.join(', ')}: these tickers match fictional companies in the sample dataset, so the app will show synthetic prices for them.`,
    )
  }
  const unrated = added.filter(
    (transaction) => !isCorporateAction(transaction.type) && transactionRate(transaction, base) === null,
  ).length
  if (unrated > 0) {
    warnings.push(
      `${unrated} transactions are not in ${base} and have no exchange rate. Their cost and gains will show as not available.`,
    )
  }
  const existing = openingBalances(portfolio).map((position) => position.ticker)
  const overlapping = tickers.filter((ticker) => existing.includes(ticker))
  if (overlapping.length > 0) {
    warnings.push(
      `${overlapping.join(', ')}: this account already holds shares with no recorded history. Imported trades are added to them, so remove those positions first if the file covers the same shares.`,
    )
  }
  return warnings
}

/** Transactions whose effect on cash is unknown because no exchange rate was recorded. */
export function unknownCashEffects(portfolio: Portfolio, added: Transaction[]): number {
  const base = baseCurrency(portfolio)
  return added.filter((transaction) => cashEffect(transaction, base) === null).length
}

/** Applies a dry run to the account, optionally moving its cash balance too. */
export function applyImport(portfolio: Portfolio, added: Transaction[], moveCash: boolean): Portfolio {
  const next = recordTransactions(portfolio, added)
  if (!moveCash) return next
  const base = baseCurrency(portfolio)
  const change = added.reduce((sum, transaction) => sum + (cashEffect(transaction, base) ?? 0), 0)
  return { ...next, cash: Math.round((portfolio.cash + change) * 100) / 100 }
}
