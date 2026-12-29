import { beforeEach, describe, expect, it, vi } from 'vitest'
import { collectBackup, decryptBackup, describeBackup, encryptBackup, restoreBackup } from './backup'
import { defaultPortfolio, defaultWatchlists, DEFAULT_PROFILE, loadWatchlists, RESEARCH_KEYS } from './store'
import { STORAGE_KEYS } from '../lib/storage'

const PASSPHRASE = 'correct horse battery'

function seed() {
  const values: Record<string, unknown> = {
    [STORAGE_KEYS.watches]: [
      { id: '1', symbol: 'MSFT', dipPercent: 5, risePercent: 5, channels: ['email'], email: 'a@b.co', phone: '', quietStart: '22:00', quietEnd: '' },
    ],
    [STORAGE_KEYS.theme]: 'dark',
    [RESEARCH_KEYS.portfolios]: [
      { ...defaultPortfolio(), transactions: [{ id: 't', date: '2024-01-01', ticker: 'ARCL', type: 'buy', quantity: 1, price: 2 }] },
    ],
    [RESEARCH_KEYS.watchlists]: defaultWatchlists(),
    [RESEARCH_KEYS.reports]: [{
      id: 'r', title: 'Überblick 🚀', module: 'overview', ticker: null, createdAt: 'x',
      assumptions: { a: 1 }, snapshot: {}, modelVersion: '1', calculationVersion: '1',
      sources: [{ provider: 'test', source: 'test', asOf: 'x', retrievedAt: 'x', currency: 'USD' }],
    }],
    [RESEARCH_KEYS.screens]: [{ id: 's', name: 'Value', criteria: { sectors: ['Technology'], ranges: { peRatio: { min: 1, max: 30 } } }, createdAt: '2026-01-01' }],
    [RESEARCH_KEYS.rules]: [{ id: 'x', type: 'price', ticker: 'ARCL', threshold: 5, enabled: true }],
    [RESEARCH_KEYS.profile]: DEFAULT_PROFILE,
    [RESEARCH_KEYS.importMappings]: { core: { columns: { date: 'Date' }, dateFormat: 'ymd', decimal: '.' } },
    [RESEARCH_KEYS.netWorth]: { currency: 'USD', rates: { EUR: 1.1 }, items: [{ id: 'i', name: 'Car', kind: 'asset', value: 1, currency: 'USD' }] },
  }
  for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value))
}

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('backup', () => {
  it('restores every key exactly after the site data is cleared', async () => {
    seed()
    localStorage.setItem(STORAGE_KEYS.user, '{"email":"secret@example.com"}')
    const before = collectBackup()
    const file = await encryptBackup(before, PASSPHRASE, '2026-01-01T00:00:00.000Z')
    expect(file).not.toContain('MSFT')
    localStorage.clear()
    const data = await decryptBackup(file, PASSPHRASE)
    expect(data).not.toHaveProperty([STORAGE_KEYS.user])
    expect(describeBackup(data)).toBe('1 alert watches, 1 portfolios, 2 watchlists, 1 saved screens, 1 reports')
    restoreBackup(data)
    expect(collectBackup()).toEqual(before)
  })

  it('clears keys the backup does not have', () => {
    seed()
    restoreBackup({})
    expect(collectBackup()).toEqual({})
    expect(describeBackup({})).toContain('0 portfolios')
  })

  it('round-trips explicitly empty research watchlists', async () => {
    const data = { [RESEARCH_KEYS.watchlists]: [] }
    const file = await encryptBackup(data, PASSPHRASE, 'now')
    restoreBackup(await decryptBackup(file, PASSPHRASE))

    expect(loadWatchlists()).toEqual([])
    expect(collectBackup()).toEqual(data)
  })

  it('clears prior price-alert delivery state when restoring', () => {
    localStorage.setItem(STORAGE_KEYS.alertState, JSON.stringify({ 'old-watch': { lastSentAt: 1, armed: false } }))

    restoreBackup({ [STORAGE_KEYS.watches]: [] })

    expect(localStorage.getItem(STORAGE_KEYS.alertState)).toBeNull()
  })

  it('rejects a wrong passphrase, tampering and foreign files', async () => {
    const file = await encryptBackup({}, PASSPHRASE, 'now')
    await expect(decryptBackup(file, 'another passphrase')).rejects.toThrow('passphrase is wrong')
    const envelope = JSON.parse(file) as Record<string, unknown>
    await expect(decryptBackup(JSON.stringify({ ...envelope, data: 'AAAA' }), PASSPHRASE)).rejects.toThrow('damaged')
    for (const text of ['not json', '[]', JSON.stringify({ ...envelope, iterations: 1e9 })]) {
      await expect(decryptBackup(text, PASSPHRASE)).rejects.toThrow('not a backup file')
    }
  })

  it('rejects unknown keys and malformed contents', async () => {
    for (const data of [{ 'pw.user': {} }, { constructor: {} }, { [RESEARCH_KEYS.portfolios]: [{ id: 'x' }] }]) {
      const file = await encryptBackup(data, PASSPHRASE, 'now')
      await expect(decryptBackup(file, PASSPHRASE)).rejects.toThrow('contents are not valid (')
    }
    const file = await encryptBackup([] as unknown as Record<string, unknown>, PASSPHRASE, 'now')
    await expect(decryptBackup(file, PASSPHRASE)).rejects.toThrow('contents are not valid.')
  })

  it('accepts a report with a ticker and rejects a non-text ticker', async () => {
    const report = {
      id: 'r', title: 'Report', module: 'overview', ticker: 'MSFT', createdAt: 'x',
      assumptions: {}, snapshot: {}, sources: [], modelVersion: '1', calculationVersion: '1',
    }
    const data = { [RESEARCH_KEYS.reports]: [report] }
    const file = await encryptBackup(data, PASSPHRASE, 'now')
    await expect(decryptBackup(file, PASSPHRASE)).resolves.toEqual(data)
    const invalid = await encryptBackup({ [RESEARCH_KEYS.reports]: [{ ...report, ticker: 5 }] }, PASSPHRASE, 'now')
    await expect(decryptBackup(invalid, PASSPHRASE)).rejects.toThrow('contents are not valid')
  })

  it('validates complete alert rules and supported types', async () => {
    const types = ['price', 'earnings', 'valuation', 'dividend', 'technical', 'concentration', 'macro']
    const rules = types.map((type, index) => ({
      id: `rule-${index}`,
      type,
      ticker: type === 'macro' || type === 'concentration' ? null : 'ARCL',
      threshold: 5,
      enabled: true,
    }))
    const validData = { [RESEARCH_KEYS.rules]: rules }
    const validFile = await encryptBackup(validData, PASSPHRASE, 'now')
    await expect(decryptBackup(validFile, PASSPHRASE)).resolves.toEqual(validData)

    const rule = { id: 'rule', type: 'price', ticker: 'ARCL', threshold: 5, enabled: true }
    const invalidRules = [
      { type: 'price', ticker: 'ARCL', threshold: 5, enabled: true },
      { id: 'rule', ticker: 'ARCL', threshold: 5, enabled: true },
      { id: 'rule', type: 'price', threshold: 5, enabled: true },
      { id: 'rule', type: 'price', ticker: 'ARCL', enabled: true },
      { id: 'rule', type: 'price', ticker: 'ARCL', threshold: 5 },
      { id: 'rule', type: 'price', ticker: { symbol: 'ARCL' }, threshold: 5, enabled: true },
      { id: 'rule', type: 'price', ticker: 'ARCL', threshold: 5, enabled: 'true' },
      { ...rule, type: 'unsupported' },
    ]
    for (const invalidRule of invalidRules) {
      const file = await encryptBackup({ [RESEARCH_KEYS.rules]: [invalidRule] }, PASSPHRASE, 'now')
      await expect(decryptBackup(file, PASSPHRASE)).rejects.toThrow(`contents are not valid (${RESEARCH_KEYS.rules})`)
    }
  })

  it('accepts only supported price-alert channels in backups', async () => {
    const watch = {
      id: 'watch',
      symbol: 'MSFT',
      dipPercent: 5,
      risePercent: 5,
      channels: ['email', 'sms', 'whatsapp'],
      email: 'a@b.co',
      phone: '+15551234567',
    }
    const validData = { [STORAGE_KEYS.watches]: [watch] }
    const validFile = await encryptBackup(validData, PASSPHRASE, 'now')
    await expect(decryptBackup(validFile, PASSPHRASE)).resolves.toEqual(validData)

    const invalidFile = await encryptBackup({
      [STORAGE_KEYS.watches]: [{ ...watch, channels: ['pager'] }],
    }, PASSPHRASE, 'now')
    await expect(decryptBackup(invalidFile, PASSPHRASE))
      .rejects.toThrow(`contents are not valid (${STORAGE_KEYS.watches})`)
  })

  it('rejects contents that would break or corrupt the app', async () => {
    const trade = { id: 't', date: '2024-01-01', ticker: 'ACME', type: 'buy', quantity: 1, price: 2 }
    const report = {
      id: 'r', title: 'Report', module: 'overview', ticker: null, createdAt: 'x',
      assumptions: {}, snapshot: {}, sources: [], modelVersion: '1', calculationVersion: '1',
    }
    const portfolios = [
      { openings: 'x' },
      { currency: 'dollars' },
      { prices: { ACME: { price: -1, currency: 'USD', asOf: 'x', source: 'x' } } },
      { transactions: [{ ...trade, type: 'bonus' }] },
      { transactions: [{ ...trade, date: '2024-31-31' }] },
      { transactions: [{ ...trade, fee: '5' }] },
    ].map((change) => ({ [RESEARCH_KEYS.portfolios]: [{ ...defaultPortfolio(), ...change }] }))
    for (const data of [
      ...portfolios,
      { [RESEARCH_KEYS.importMappings]: { a: {} } },
      { [RESEARCH_KEYS.netWorth]: { currency: 'USD', rates: { EUR: 0 }, items: [] } },
      { [RESEARCH_KEYS.profile]: { ...DEFAULT_PROFILE, horizonYears: undefined } },
      { [RESEARCH_KEYS.profile]: { ...DEFAULT_PROFILE, riskTolerance: 'unknown' } },
      { [RESEARCH_KEYS.screens]: [{ id: 's', name: 'Value' }] },
      { [RESEARCH_KEYS.screens]: [{ id: 's', name: 'Value', createdAt: 'x', criteria: { sectors: [5] } }] },
      { [RESEARCH_KEYS.screens]: [{ id: 's', name: 'Value', createdAt: 'x', criteria: { ranges: { peRatio: { min: '5' } } } }] },
      { [RESEARCH_KEYS.reports]: [{ ...report, sources: [{}] }] },
      { [RESEARCH_KEYS.reports]: [{ ...report, assumptions: { growth: {} } }] },
      { [RESEARCH_KEYS.reports]: [{ ...report, snapshot: { value: [] } }] },
    ]) {
      const file = await encryptBackup(data, PASSPHRASE, 'now')
      await expect(decryptBackup(file, PASSPHRASE)).rejects.toThrow('contents are not valid (')
    }
  })

  it('puts the previous data back when storage runs out', () => {
    seed()
    const before = collectBackup()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota')
    })
    expect(() => restoreBackup({ [STORAGE_KEYS.theme]: 'light' })).toThrow('existing data is unchanged')
    expect(collectBackup()).toEqual(before)
  })

  it('rejects unserializable backup values before changing storage', () => {
    seed()
    const before = collectBackup()
    const set = vi.spyOn(Storage.prototype, 'setItem')
    const remove = vi.spyOn(Storage.prototype, 'removeItem')
    expect(() => restoreBackup({ [STORAGE_KEYS.theme]: undefined })).toThrow('backup contents are not valid')
    expect(set).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(collectBackup()).toEqual(before)
  })

  it('does not touch existing data when every write fails', () => {
    seed()
    const before = collectBackup()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const remove = vi.spyOn(Storage.prototype, 'removeItem')
    expect(() => restoreBackup({ [STORAGE_KEYS.theme]: 'light' })).toThrow('existing data is unchanged')
    expect(remove).not.toHaveBeenCalled()
    expect(collectBackup()).toEqual(before)
  })

  it('rolls back only successful writes when a later write fails', () => {
    seed()
    const before = collectBackup()
    const setItem = Storage.prototype.setItem
    let attempts = 0
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      attempts += 1
      if (attempts === 2) throw new Error('quota')
      setItem.call(this, key, value)
    })
    const remove = vi.spyOn(Storage.prototype, 'removeItem')
    expect(() => restoreBackup({ [STORAGE_KEYS.watches]: [], [STORAGE_KEYS.theme]: 'light' }))
      .toThrow('existing data is unchanged')
    expect(remove).not.toHaveBeenCalled()
    expect(collectBackup()).toEqual(before)
  })

  it('reports a failed rollback without touching unchanged keys', () => {
    seed()
    const before = collectBackup()
    const setItem = Storage.prototype.setItem
    let attempts = 0
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      attempts += 1
      if (attempts > 1) throw new Error('blocked')
      setItem.call(this, key, value)
    })
    const remove = vi.spyOn(Storage.prototype, 'removeItem')
    expect(() => restoreBackup({ [STORAGE_KEYS.watches]: [], [STORAGE_KEYS.theme]: 'light' }))
      .toThrow('rollback failed')
    expect(remove).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.watches)!)).toEqual([])
    expect(JSON.parse(localStorage.getItem(STORAGE_KEYS.theme)!)).toEqual(before[STORAGE_KEYS.theme])
    expect(JSON.parse(localStorage.getItem(RESEARCH_KEYS.portfolios)!)).toEqual(before[RESEARCH_KEYS.portfolios])
  })
})
