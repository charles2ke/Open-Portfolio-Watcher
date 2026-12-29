import { beforeEach, describe, expect, it, vi } from 'vitest'
import { collectBackup, decryptBackup, describeBackup, encryptBackup, restoreBackup } from './backup'
import { defaultPortfolio, defaultWatchlists, DEFAULT_PROFILE, RESEARCH_KEYS } from './store'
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
    [RESEARCH_KEYS.reports]: [{ id: 'r', title: 'Überblick 🚀', createdAt: 'x', assumptions: { a: 1 }, snapshot: {}, sources: [{}] }],
    [RESEARCH_KEYS.screens]: [{ id: 's', name: 'Value' }],
    [RESEARCH_KEYS.rules]: [{ id: 'x', type: 'price', threshold: 5 }],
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

  it('rejects contents that would break or corrupt the app', async () => {
    const trade = { id: 't', date: '2024-01-01', ticker: 'ACME', type: 'buy', quantity: 1, price: 2 }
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
})
