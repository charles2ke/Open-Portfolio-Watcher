import { describe, expect, it } from 'vitest'
import {
  applyImport,
  IMPORT_PRESETS,
  mappingFits,
  mappingFromPreset,
  parseCsv,
  parseDate,
  parseNumber,
  parseRatio,
  parseType,
  previewImport,
} from './csvImport'
import type { Portfolio } from './types'

const account = (overrides: Partial<Portfolio> = {}): Portfolio => ({
  id: 'a', name: 'Broker', cash: 1000, benchmark: 'x', positions: [], transactions: [], ...overrides,
})

function preview(csv: string, presetId = 'generic', portfolio = account()) {
  const table = parseCsv(csv)
  const preset = IMPORT_PRESETS.find((entry) => entry.id === presetId)!
  return previewImport(table, mappingFromPreset(preset, table.headers), portfolio, 'imp')
}

describe('parseCsv', () => {
  it('handles a BOM, CRLF, quotes, embedded newlines and blank lines', () => {
    const table = parseCsv('\uFEFFDate,Note\r\n2024-01-01,"a ""b"", c\nd"\r\n\r\n2024-01-02,x\r\n')
    expect(table.headers).toEqual(['Date', 'Note'])
    expect(table.rows).toEqual([
      { line: 2, cells: ['2024-01-01', 'a "b", c\nd'] },
      { line: 5, cells: ['2024-01-02', 'x'] },
    ])
  })

  it('detects semicolons and tabs, and tolerates empty input', () => {
    expect(parseCsv('a;b\n1;2').headers).toEqual(['a', 'b'])
    expect(parseCsv('a\tb\n1\t2').rows[0].cells).toEqual(['1', '2'])
    expect(parseCsv('')).toEqual({ headers: [], rows: [] })
  })

  it('ignores delimiters inside quoted header fields when detecting the delimiter', () => {
    const table = parseCsv('"Date;history;source;more",Type,Ticker\n2024-01-02,Buy,ACME')
    expect(table.headers).toEqual(['Date;history;source;more', 'Type', 'Ticker'])
    expect(table.rows[0].cells).toEqual(['2024-01-02', 'Buy', 'ACME'])
  })

  it('handles escaped quotes in quoted headers during delimiter detection', () => {
    const table = parseCsv('"Date ""old; raw""; source";Type;Ticker\n2024-01-02;Buy;ACME')
    expect(table.headers).toEqual(['Date "old; raw"; source', 'Type', 'Ticker'])
    expect(table.rows[0].cells).toEqual(['2024-01-02', 'Buy', 'ACME'])
  })

  it('rejects unterminated quoted fields', () => {
    expect(() => parseCsv('Date,Type\n2024-01-02,"Buy')).toThrow(
      'Unterminated quoted field starting on line 2.',
    )
  })
})

describe('value parsing', () => {
  it('parses numbers strictly', () => {
    expect(parseNumber('$1,234.50', '.')).toBe(1234.5)
    expect(parseNumber('(12.5)', '.')).toBe(-12.5)
    expect(parseNumber('1.234,5', ',')).toBe(1234.5)
    expect(parseNumber('.5', '.')).toBe(0.5)
    for (const bad of ['1,5', '12,34', 'abc', '', '-', '1.2.3']) expect(parseNumber(bad, '.')).toBeNull()
    expect(parseNumber('9'.repeat(310), '.')).toBeNull()
    expect(parseNumber(`(${'9'.repeat(310)})`, '.')).toBeNull()
  })

  it('parses dates only in the chosen format', () => {
    expect(parseDate('2024-01-05T10:00:00Z', 'ymd')).toBe('2024-01-05')
    expect(parseDate('01/05/2024 as of 01/03/2024', 'mdy')).toBe('2024-01-05')
    expect(parseDate('5.1.2024', 'dmy')).toBe('2024-01-05')
    expect(parseDate('13/01/2024', 'mdy')).toBeNull()
    expect(parseDate('01/05/2024', 'ymd')).toBeNull()
    expect(parseDate('2024-01-05', 'dmy')).toBeNull()
  })

  it('parses ratios and types', () => {
    expect(parseRatio('4:1', '.')).toBe(4)
    expect(parseRatio('3/2', '.')).toBe(1.5)
    expect(parseRatio('2 for 1', '.')).toBe(2)
    expect(parseRatio('0.1', '.')).toBe(0.1)
    for (const bad of ['', '1:2:3', '4:0']) expect(parseRatio(bad, '.')).toBeNull()
    expect(parseType('STOCK SPLIT')).toBe('split')
    expect(parseType('Qualified Dividend')).toBe('dividend')
    expect(parseType('journal')).toBeNull()
  })
})

describe('previewImport', () => {
  it.each(['2', '-2'])('preserves shares despite a mapped ratio for ticker changes (%s)', (ratio) => {
    const result = preview([
      'Date,Type,Ticker,Quantity,Price,Ratio,New ticker',
      `2024-01-02,ticker change,OLD,,,${ratio},NEW`,
    ].join('\n'), 'generic', account({ positions: [{ ticker: 'OLD', quantity: 10 }] }))
    expect(result.errors).toBe(0)
    expect(result.added[0]).toMatchObject({
      type: 'ticker-change',
      ticker: 'OLD',
      newTicker: 'NEW',
    })
    if (ratio === '2') expect(result.added[0].ratio).toBe(2)
    expect(applyImport(account({ positions: [{ ticker: 'OLD', quantity: 10 }] }), result.added, false).positions)
      .toEqual([{ ticker: 'NEW', quantity: 10 }])
  })

  it('detects duplicate ticker changes even when their ignored ratios differ', () => {
    const change = {
      id: 'existing', date: '2024-01-02', ticker: 'OLD', type: 'ticker-change' as const,
      quantity: 0, price: 0, newTicker: 'NEW', ratio: 3,
    }
    const csv = 'Date,Type,Ticker,Quantity,Price,Ratio,New ticker\n2024-01-02,ticker change,OLD,,,2,NEW'
    const result = preview(csv, 'generic', account({ transactions: [change] }))
    expect(result.duplicates).toBe(1)
    expect(result.added).toEqual([])
  })

  it('rejects a fee too large to represent before importing', () => {
    const fee = '9'.repeat(310)
    const result = preview(`Date,Type,Ticker,Quantity,Price,Fee\n2024-01-02,Buy,ACME,1,1,${fee}`)
    expect(result.rows[0]).toMatchObject({
      status: 'error',
      message: `“${fee}” is not a valid number for fee.`,
      transaction: null,
    })
  })

  const csv = [
    'Date,Type,Ticker,Quantity,Price,Fee,Currency,FX Rate,Ratio,New ticker,Amount',
    '2024-01-02,Buy,ACME,10,100,1,USD,,,,',
    '2024-01-02,Buy,ACME,10,100,1,USD,,,,',
    '2024-02-01,Split,ACME,,,,,,2:1,,',
    '2024-03-01,Dividend,ACME,,,1.5,USD,,,,10',
    '2024-03-02,Symbol change,ACME,,,,,,,NEWCO,',
    '2024-03-03,Deposit,,500,,,,,,,',
    '2024-03-04,Withdrawal,,2,50,,,,,,',
    '2024-03-05,Buy,EURO,1,10,,eur,1.1,,,',
  ].join('\n')

  it('reads every supported type and applies it with cash', () => {
    const result = preview(csv)
    expect(result.rows.map((row) => row.status)).toEqual(Array(8).fill('new'))
    expect(result.warnings).toEqual([])
    const applied = applyImport(account(), result.added, true)
    expect(applied.positions).toEqual([{ ticker: 'NEWCO', quantity: 40 }, { ticker: 'EURO', quantity: 1 }])
    // 1000 - 2 * 1001 + 8.5 + 500 - 100 - 11
    expect(applied.cash).toBe(-604.5)
    expect(applyImport(account(), result.added, false).cash).toBe(1000)
  })

  it('skips rows already recorded, counting identical fills separately', () => {
    const imported = applyImport(account(), preview(csv).added, false)
    expect(preview(csv, 'generic', imported)).toMatchObject({ added: [], duplicates: 8, errors: 0 })
    const once = { ...imported, transactions: imported.transactions.slice(0, 1) }
    expect(preview(csv, 'generic', once)).toMatchObject({ duplicates: 1 })
  })

  it('distinguishes foreign-currency fills by exchange rate in duplicate detection', () => {
    const existing = account({
      transactions: [{
        id: 'old',
        date: '2024-01-02',
        ticker: 'ACME',
        type: 'buy',
        quantity: 1,
        price: 100,
        currency: 'EUR',
        fxRate: 1.1,
      }],
    })
    const result = preview(
      'Date,Type,Ticker,Quantity,Price,Currency,FX Rate\n2024-01-02,Buy,ACME,1,100,EUR,1.2',
      'generic',
      existing,
    )
    expect(result.rows[0].status).toBe('new')
  })

  it('allows incremental identical fills to remain new after existing duplicates', () => {
    const fill = {
      id: 'old',
      date: '2024-01-02',
      ticker: 'ACME',
      type: 'buy' as const,
      quantity: 10,
      price: 100,
    }
    const existing = account({ transactions: [fill, { ...fill, id: 'older' }] })
    const result = preview(
      'Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,ACME,10,100\n2024-01-02,Buy,ACME,10,100\n2024-01-02,Buy,ACME,10,100',
      'generic',
      existing,
    )
    expect(result.rows.map((row) => row.status)).toEqual(['duplicate', 'duplicate', 'new'])
  })

  it('includes selected duplicate matches without including invalid rows', () => {
    const table = parseCsv([
      'Date,Type,Ticker,Quantity,Price',
      '2024-01-02,Buy,ACME,10,100',
      '2024-01-03,Buy,OTHER,1,1',
      'bad,Buy,ACME,1,1',
    ].join('\n'))
    const mapping = mappingFromPreset(IMPORT_PRESETS[0], table.headers)
    const portfolio = account({
      transactions: [{ id: 'old', date: '2024-01-02', ticker: 'ACME', type: 'buy', quantity: 10, price: 100 }],
    })
    const result = previewImport(table, mapping, portfolio, 'imp', '2024-12-31', true)
    expect(result.rows.map((row) => row.status)).toEqual(['duplicate', 'new', 'error'])
    expect(result.added.map((transaction) => transaction.ticker)).toEqual(['ACME', 'OTHER'])
  })

  it('maps spin-off cost share and includes it in duplicate fingerprints', () => {
    const csv = 'Date,Type,Ticker,Ratio,New ticker,Cost share\n2024-01-02,Spin-off,ACME,1:4,SPN,100'
    const result = preview(csv)
    expect(result.rows[0]).toMatchObject({ status: 'new', transaction: { costShare: 1 } })

    const imported = applyImport(account(), result.added, false)
    expect(preview(csv, 'generic', imported).rows[0].status).toBe('duplicate')

    const different = account({
      transactions: [{
        id: 'old',
        date: '2024-01-02',
        ticker: 'ACME',
        type: 'spin-off',
        quantity: 0,
        price: 0,
        ratio: 0.25,
        newTicker: 'SPN',
        costShare: 0.3,
      }],
    })
    expect(preview(csv, 'generic', different).rows[0].status).toBe('new')
  })

  it.each([
    ['0.5', 0.005],
    ['1', 0.01],
    ['100', 1],
  ])('maps spin-off cost share percentage %s correctly', (raw, expected) => {
    const csv = `Date,Type,Ticker,Ratio,New ticker,Cost share\n2024-01-02,Spin-off,ACME,1:4,SPN,${raw}`
    expect(preview(csv).added[0].costShare).toBe(expected)
  })

  it('rejects spin-off cost shares above 100%', () => {
    const csv = 'Date,Type,Ticker,Ratio,New ticker,Cost share\n2024-01-02,Spin-off,ACME,1:4,SPN,100.1'
    expect(preview(csv).rows[0]).toMatchObject({
      status: 'error',
      message: 'The cost share must be from 0 to 100%.',
    })
  })

  it.each([
    ['not-a-number', 'not a valid number for costShare'],
    ['-0.1', 'The cost share must be from 0 to 100%.'],
  ])('rejects invalid spin-off cost share %s', (value, message) => {
    const csv = `Date,Type,Ticker,Ratio,New ticker,Cost share\n2024-01-02,Spin-off,ACME,1:4,SPN,${value}`
    expect(preview(csv).rows[0]).toMatchObject({
      status: 'error',
      message: expect.stringContaining(message),
    })
  })

  it('rejects future-dated activity at a testable current-date boundary', () => {
    const csv = 'Date,Type,Ticker,Quantity,Price\n2024-01-03,Buy,ACME,1,100'
    const table = parseCsv(csv)
    const preset = IMPORT_PRESETS.find((entry) => entry.id === 'generic')!
    const mapping = mappingFromPreset(preset, table.headers)
    const atBoundary = previewImport(table, mapping, account(), 'imp', '2024-01-03')
    const afterBoundary = previewImport(table, mapping, account(), 'imp', '2024-01-02')
    expect(atBoundary.rows[0].status).toBe('new')
    expect(afterBoundary.rows[0]).toMatchObject({
      status: 'error',
      message: expect.stringContaining('in the future'),
    })
  })

  it.each([
    ['2024-01-02,Journal,ACME,1,1', 'Unrecognised type'],
    ['02/01/2024,Buy,ACME,1,1', 'not a valid date'],
    ['2024-01-02,Buy,ACME,one,1', 'not a valid number for quantity'],
    ['2024-01-02,Buy,ACME,1,', 'price is missing'],
    ['2024-01-02,Dividend,ACME,1,', 'dividend amount is missing'],
    ['2024-01-02,Split,ACME,1,1', 'ratio'],
    ['2024-01-02,Buy,?,1,1', 'valid ticker'],
    ['2024-01-02,Buy', 'price is missing'],
  ])('reports the line and reason for %s', (row, message) => {
    const result = preview(`Date,Type,Ticker,Quantity,Price\n${row}`)
    expect(result.errors).toBe(1)
    expect(result.rows[0]).toMatchObject({ line: 2, status: 'error', transaction: null })
    expect(result.rows[0].message).toContain(message)
  })

  it('rejects rows with more fields than the header', () => {
    const result = preview(
      'Date,Type,Ticker,Quantity,Price\n2024-01-02,Buy,ACME,1,10,unexpected',
    )
    expect(result.rows[0]).toMatchObject({
      line: 2,
      status: 'error',
      message: 'This row has 6 fields, but the header has 5.',
      transaction: null,
    })
    expect(result.added).toEqual([])
  })

  it('accepts conventional minus signs and refuses reversals', () => {
    const result = preview(
      [
        'Date,Type,Ticker,Quantity,Price,Fee,Amount',
        '2024-01-02,Buy,ACME,10,5,-1,-51',
        '2024-01-03,Sell,ACME,-4,6,,24',
        '2024-01-04,Withdrawal,,,,,-20',
        '2024-01-05,Dividend,ACME,,,,50',
        '2024-01-06,Dividend,ACME,,,,-50',
        '2024-01-07,Buy,ACME,-10,5,,50',
        '2024-01-08,Deposit,,,,,-500',
      ].join('\n'),
    )
    expect(result.rows.map((row) => row.status)).toEqual(['new', 'new', 'new', 'new', 'error', 'error', 'error'])
    expect(result.rows[4].message).toContain('looks like a reversal')
    expect(result.added.slice(0, 3)).toMatchObject([
      { quantity: 10, fee: 1 },
      { quantity: 4, price: 6 },
      { quantity: 1, price: 20 },
    ])
  })

  it('does not infer gross dividend income from NetAmount', () => {
    const table = parseCsv('Date,Type,Ticker,NetAmount\n2024-01-02,Dividend,ACME,90')
    const mapping = mappingFromPreset(IMPORT_PRESETS[0], table.headers)
    expect(mapping.columns.amount).toBeUndefined()
    expect(previewImport(table, mapping, account(), 'imp').rows[0]).toMatchObject({
      status: 'error',
      message: 'The dividend amount is missing.',
    })
  })

  it.each(['Transfer in', 'Transfer out', 'TRANSFER_IN', 'TRANSFER_OUT', 'Stock transfer'])(
    'rejects ambiguous Wealthfolio-style transfer type %s',
    (activityType) => {
      const result = preview(`Date,Activity type,Symbol,Quantity,Unit price,Amount\n2024-01-02,${activityType},ACME,10,100,1000`, 'wealthfolio')
      expect(result.rows[0]).toMatchObject({
        status: 'error',
        transaction: null,
      })
      expect(result.rows[0].message).toContain('Unsupported transfer')
    },
  )

  it('rejects cash rows without a usable amount', () => {
    const result = preview(
      'Date,Type,Ticker,Quantity,Price,Amount\n2024-01-02,Deposit,,,',
    )
    expect(result.rows[0]).toMatchObject({
      status: 'error',
      message: 'The cash amount is missing.',
    })
  })

  it('rejects a zero-value deposit rather than importing a null cash movement', () => {
    const result = preview(
      'Date,Type,Ticker,Quantity,Price,Amount\n2024-01-02,Deposit,,,,0',
    )
    expect(result.rows[0]).toMatchObject({
      status: 'error',
      message: 'The cash amount must be greater than 0.',
    })
  })

  it('rejects negative sell proceeds that do not reflect fees', () => {
    const result = preview(
      'Date,Type,Ticker,Quantity,Price,Amount\n2024-01-02,Sell,ACME,4,6,-24',
    )
    expect(result.rows[0].status).toBe('error')
    expect(result.rows[0].message).toContain('reversal')
  })

  it('allows positive gross buy amounts and valid cash and dividend amounts without trade columns', () => {
    const result = preview(
      [
        'Date,Type,Ticker,Quantity,Price,Amount',
        '2024-01-02,Buy,ACME,1,100,100',
        '2024-01-03,Deposit,,,,500',
        '2024-01-04,Dividend,ACME,,,10',
      ].join('\n'),
    )
    expect(result.rows.map((row) => row.status)).toEqual(['new', 'new', 'new'])
  })

  it('warns about sample tickers, missing rates and holdings without history', () => {
    const { warnings } = preview(
      'Date,Type,Ticker,Quantity,Price,Currency\n2024-01-02,Buy,ARCL,1,1,EUR',
      'generic',
      account({ positions: [{ ticker: 'ARCL', quantity: 3 }] }),
    )
    expect(warnings).toHaveLength(3)
    const applied = applyImport(account(), preview('Date,Type,Ticker,Quantity,Price,Currency\n2024-01-02,Buy,ACME,1,1,EUR').added, true)
    expect(applied.cash).toBe(1000)
  })
})

describe('presets', () => {
  it.each([
    ['ghostfolio', 'Date,Code,DataSource,Currency,Price,Quantity,Action,Fee,Note\n2024-01-02,ACME,YAHOO,USD,100,10,buy,1,'],
    ['wealthfolio', 'date,symbol,quantity,activityType,unitPrice,currency,fee,amount\n2024-01-02T00:00:00Z,ACME,10,BUY,100,USD,1,'],
    ['us-broker', 'Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount\n01/02/2024,Buy,ACME,Acme Inc,10,$100.00,$1.00,"-$1,001.00"'],
  ])('maps the %s layout', (id, csv) => {
    expect(preview(csv, id).added).toEqual([
      expect.objectContaining({ date: '2024-01-02', type: 'buy', ticker: 'ACME', quantity: 10, price: 100, fee: 1 }),
    ])
  })

  it('reuses a remembered mapping only when its columns are present', () => {
    const mapping = mappingFromPreset(IMPORT_PRESETS[0], ['Date', 'Symbol'])
    expect(mapping.columns).toEqual({ date: 'Date', ticker: 'Symbol' })
    expect(mappingFits(mapping, ['Date', 'Symbol', 'X'])).toBe(true)
    expect(mappingFits(mapping, ['Date'])).toBe(false)
    expect(mappingFits(undefined, [])).toBe(false)

    const withOptional = {
      ...mapping,
      columns: { ...mapping.columns, costShare: 'Cost share' },
    }
    expect(mappingFits(withOptional, ['Date', 'Symbol', 'Cost share'])).toBe(true)
    expect(mappingFits(withOptional, ['Date', 'Symbol'])).toBe(false)
  })
})

describe('import reconciliation', () => {
  const header = 'Date,Type,Ticker,Quantity,Price,Fee,Amount\n'

  it.each([
    'buy,10,100,5,-1005',
    'buy,10,100,5,1000',
    'sell,10,100,5,995',
    'sell,10,100,5,1000',
    'sell,1,1,2,-1',
    'buy,0.333,150.12,0,50',
  ])('accepts a total that agrees with the trade: %s', (row) => {
    const [type, ...values] = row.split(',')
    const result = preview(`${header}2024-01-02,${type},ACME,${values.join(',')}`, 'generic', account({
      positions: [{ ticker: 'ACME', quantity: 20 }],
    }))
    expect(result.errors).toBe(0)
  })

  it.each(['buy,10,100,5,-3000', 'sell,10,100,5,1005', 'sell,10,100,5,3000'])(
    'reports an inconsistent total: %s',
    (row) => {
      const [type, ...values] = row.split(',')
      const result = preview(`${header}2024-01-02,${type},ACME,${values.join(',')}`)
      expect(result.added).toEqual([])
      expect(result.rows[0].message).toContain('does not match the quantity, price and fee')
    },
  )

  it('rejects every trade of a security that would be oversold, including linked ones', () => {
    const result = preview([
      'Date,Type,Ticker,Quantity,Price,Ratio,New ticker',
      '2024-01-02,sell,ACME,10,100,,',
      '2024-02-02,buy,ACME,10,100,,',
      '2024-03-02,ticker change,ACME,,,,ACMX',
      '2024-04-02,buy,ACMX,1,100,,',
      '2024-04-02,buy,OTHR,1,100,,',
      '2024-04-03,dividend,ACME,1,5,,',
    ].join('\n'))
    expect(result.added.map(({ type, ticker }) => `${type} ${ticker}`)).toEqual(['buy OTHR', 'dividend ACME'])
    expect(result.errors).toBe(4)
    expect(result.rows[0].message).toContain('more shares sold than were held')
  })

  it('accepts sales covered by opening shares, and purchases that reduce an existing shortfall', () => {
    const held = account({ positions: [{ ticker: 'ACME', quantity: 10 }] })
    expect(preview('Date,Type,Ticker,Quantity,Price\n2024-01-02,sell,ACME,10,100', 'generic', held).errors).toBe(0)
    const short = account({ transactions: [{ id: 's', date: '2024-02-01', ticker: 'ACME', type: 'sell', quantity: 10, price: 100 }] })
    expect(preview('Date,Type,Ticker,Quantity,Price\n2024-01-02,buy,ACME,4,100', 'generic', short).errors).toBe(0)
  })

  it('checks sales of a hand-edited holding against its current position', () => {
    const removed = account({
      transactions: [
        { id: 'b', date: '2023-01-02', ticker: 'OLD', type: 'buy', quantity: 10, price: 100 },
        { id: 't', date: '2023-02-01', ticker: 'OLD', type: 'ticker-change', quantity: 0, price: 0, newTicker: 'NEW' },
      ],
    })
    const sale = 'Date,Type,Ticker,Quantity,Price\n2024-01-02,sell,NEW,8,100'
    expect(preview(sale, 'generic', removed).errors).toBe(1)
    expect(preview(sale, 'generic', { ...removed, positions: [{ ticker: 'NEW', quantity: 10 }] }).errors).toBe(0)
  })
})
