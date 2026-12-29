import { ALERT_CHANNELS } from '../lib/alerts'
import { isValidSymbol } from '../lib/market'
import { STORAGE_KEYS } from '../lib/storage'
import { IMPORT_FIELDS } from './csvImport'
import { TRANSACTION_LABELS, validateTransaction } from './ledger'
import { METRICS } from './screener'
import { RESEARCH_KEYS } from './store'
import type { ResearchAlertType, Transaction } from './types'

/**
 * Encrypted backup of everything the user created. The file is encrypted in the
 * browser with a key derived from the passphrase; nothing is uploaded. Sign-in
 * details and alert delivery state are deliberately left out.
 */

const FORMAT = 'portfolio-watcher-backup'
const VERSION = 1
const ITERATIONS = 600_000
/** Upper bound accepted from a file, so a crafted one cannot freeze the page. */
const MAX_ITERATIONS = 5_000_000
export const MIN_PASSPHRASE_LENGTH = 12
export const MAX_BACKUP_BYTES = 20 * 1024 * 1024

type Check = (value: unknown) => boolean

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const isText: Check = (value) => typeof value === 'string'
const isNumber: Check = (value) => typeof value === 'number' && Number.isFinite(value)
const isSymbol: Check = (value) => typeof value === 'string' && isValidSymbol(value)

function shape(fields: Record<string, Check>): Check {
  return (value) => isRecord(value) && Object.entries(fields).every(([key, check]) => check(value[key]))
}

const isPositive: Check = (value) => isNumber(value) && Number(value) > 0
const isCurrency: Check = (value) => isText(value) && /^[A-Z]{3}$/.test(String(value))
const isTime: Check = (value) => isText(value) && /^(\d{2}:\d{2})?$/.test(String(value))

function optional(check: Check): Check {
  return (value) => value === undefined || check(value)
}

function oneOf(...values: string[]): Check {
  return (value) => values.includes(value as string)
}

/** A record whose every value passes the check. */
function mapOf(check: Check): Check {
  return (value) => isRecord(value) && Object.values(value).every(check)
}

function list(check: Check): Check {
  return (value) => Array.isArray(value) && value.every(check)
}

const isPosition = shape({ ticker: isSymbol, quantity: isNumber })
const isScalar: Check = (value) => value === null || isText(value) || isNumber(value)
const isRanges: Check = (value) =>
  isRecord(value) && Object.entries(value).every(([key, range]) =>
    METRICS.some((metric) => metric.key === key) &&
    shape({ min: optional(isNumber), max: optional(isNumber) })(range),
  )
const isCriteria = shape({
  sectors: optional(list(isText)),
  industries: optional(list(isText)),
  countries: optional(list(isText)),
  ranges: optional(isRanges),
})

const ALERT_RULE_TYPES = [
  'price',
  'earnings',
  'valuation',
  'dividend',
  'technical',
  'concentration',
  'macro',
] as const satisfies readonly ResearchAlertType[]

const isAlertRule: Check = (value) =>
  isRecord(value) &&
  shape({
    id: isText,
    type: oneOf(...ALERT_RULE_TYPES),
    ticker: (ticker) => ticker === null || isText(ticker),
    threshold: isNumber,
    enabled: (enabled) => typeof enabled === 'boolean',
  })(value)

const isTransaction: Check = (value) =>
  shape({
    id: isText,
    date: isText,
    ticker: isText,
    type: oneOf(...Object.keys(TRANSACTION_LABELS)),
    quantity: isNumber,
    price: isNumber,
    fee: optional(isNumber),
    currency: optional(isText),
    fxRate: optional(isNumber),
    ratio: optional(isNumber),
    newTicker: optional(isText),
    costShare: optional(isNumber),
  })(value) && validateTransaction(value as Transaction) === null

/** Every key a backup may contain, with the minimum shape the app relies on. */
const CHECKS: Record<string, Check> = {
  [STORAGE_KEYS.watches]: list(
    shape({
      id: isText, symbol: isSymbol, dipPercent: isNumber, risePercent: isNumber,
      channels: list(oneOf(...ALERT_CHANNELS)), email: isText, phone: isText,
      targetBelow: optional(isNumber), targetAbove: optional(isNumber), cooldownMinutes: optional(isNumber),
      quietStart: optional(isTime), quietEnd: optional(isTime),
    }),
  ),
  [STORAGE_KEYS.theme]: (value) => value === 'light' || value === 'dark',
  [RESEARCH_KEYS.portfolios]: list(
    shape({
      id: isText,
      name: isText,
      cash: isNumber,
      benchmark: isText,
      positions: list(isPosition),
      transactions: list(isTransaction),
      currency: optional(isCurrency),
      openings: optional(list(isPosition)),
      prices: optional(mapOf(shape({ price: isPositive, currency: isCurrency, asOf: isText, source: isText }))),
    }),
  ),
  [RESEARCH_KEYS.watchlists]: list(shape({ id: isText, name: isText, tickers: list(isText) })),
  [RESEARCH_KEYS.reports]: list(
    shape({
      id: isText,
      title: isText,
      module: isText,
      ticker: (value) => value === null || isText(value),
      createdAt: isText,
      assumptions: mapOf(isScalar),
      snapshot: mapOf(isScalar),
      sources: list(shape({
        provider: isText,
        source: isText,
        asOf: isText,
        retrievedAt: isText,
        currency: isText,
      })),
      modelVersion: isText,
      calculationVersion: isText,
    }),
  ),
  [RESEARCH_KEYS.screens]: list(shape({
    id: isText,
    name: isText,
    criteria: isCriteria,
    createdAt: isText,
  })),
  [RESEARCH_KEYS.rules]: list(isAlertRule),
  [RESEARCH_KEYS.profile]: shape({
    investmentAmount: isNumber,
    horizonYears: isNumber,
    riskTolerance: oneOf('conservative', 'balanced', 'growth', 'aggressive'),
    incomeNeedPercent: isNumber,
    liquidityReservePercent: isNumber,
    accountType: oneOf('taxable', 'tax-deferred', 'tax-free'),
    monthlyContribution: isNumber,
  }),
  [RESEARCH_KEYS.importMappings]: mapOf(
    shape({
      columns: shape(Object.fromEntries(IMPORT_FIELDS.map((field) => [field.id, optional(isText)]))),
      dateFormat: oneOf('ymd', 'mdy', 'dmy'),
      decimal: oneOf('.', ','),
    }),
  ),
  [RESEARCH_KEYS.netWorth]: shape({
    currency: isCurrency,
    rates: mapOf(isPositive),
    items: list(
      shape({ id: isText, name: isText, kind: oneOf('asset', 'liability'), value: isPositive, currency: isCurrency }),
    ),
  }),
}

export type BackupData = Record<string, unknown>

/** Reads the stored user data that exists; absent keys are left out. */
export function collectBackup(): BackupData {
  const data: BackupData = {}
  for (const key of Object.keys(CHECKS)) {
    const raw = globalThis.localStorage.getItem(key)
    if (raw !== null) data[key] = JSON.parse(raw)
  }
  return data
}

/** Human-readable contents, shown before a restore replaces anything. */
export function describeBackup(data: BackupData): string {
  const count = (key: string) => (Array.isArray(data[key]) ? (data[key] as unknown[]).length : 0)
  return [
    `${count(STORAGE_KEYS.watches)} alert watches`,
    `${count(RESEARCH_KEYS.portfolios)} portfolios`,
    `${count(RESEARCH_KEYS.watchlists)} watchlists`,
    `${count(RESEARCH_KEYS.screens)} saved screens`,
    `${count(RESEARCH_KEYS.reports)} reports`,
  ].join(', ')
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypts the data with AES-256-GCM into a self-describing JSON file. */
export async function encryptBackup(data: BackupData, passphrase: string, createdAt: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt, ITERATIONS)
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(JSON.stringify(data)),
  )
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    createdAt,
    iterations: ITERATIONS,
    salt: toBase64(salt),
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(encrypted)),
  })
}

function parseEnvelope(text: string): { iterations: number; salt: string; iv: string; data: string } | null {
  try {
    const value: unknown = JSON.parse(text)
    const valid =
      isRecord(value) &&
      value.format === FORMAT &&
      value.version === VERSION &&
      Number.isInteger(value.iterations) &&
      Number(value.iterations) > 0 &&
      Number(value.iterations) <= MAX_ITERATIONS &&
      [value.salt, value.iv, value.data].every(isText)
    return valid ? (value as ReturnType<typeof parseEnvelope>) : null
  } catch {
    return null
  }
}

/** Decrypts and validates a backup file. Throws with a message for the user. */
export async function decryptBackup(text: string, passphrase: string): Promise<BackupData> {
  const envelope = parseEnvelope(text)
  if (!envelope) throw new Error('This is not a backup file this version can read.')
  let data: unknown
  try {
    const key = await deriveKey(passphrase, fromBase64(envelope.salt), envelope.iterations)
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(envelope.iv) },
      key,
      fromBase64(envelope.data),
    )
    data = JSON.parse(new TextDecoder().decode(decrypted))
  } catch {
    throw new Error('The passphrase is wrong or the file is damaged.')
  }
  if (!isRecord(data)) throw new Error('The backup contents are not valid.')
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(CHECKS, key) || !CHECKS[key](value)) {
      throw new Error(`The backup contents are not valid (${key}).`)
    }
  }
  return data
}

/**
 * Replaces the stored user data with the backup. Keys the backup does not have
 * are cleared so the result matches the exported state. Alert delivery state is
 * discarded. If storage fails midway,
 * rollback is attempted and any rollback failure is reported.
 */
export function restoreBackup(data: BackupData): void {
  const keys = [...Object.keys(CHECKS), STORAGE_KEYS.alertState]
  const changes = keys.map((key) => {
    const previous = globalThis.localStorage.getItem(key)
    const next = Object.hasOwn(data, key) ? JSON.stringify(data[key]) : null
    if (next === undefined) throw new Error('The backup contents are not valid.')
    return { key, previous, next }
  }).filter(({ previous, next }) => previous !== next)
  const ordered = [...changes.filter(({ next }) => next !== null), ...changes.filter(({ next }) => next === null)]
  const written: typeof changes = []
  const write = (key: string, value: string | null) => {
    if (value === null) globalThis.localStorage.removeItem(key)
    else globalThis.localStorage.setItem(key, value)
  }
  try {
    for (const change of ordered) {
      write(change.key, change.next)
      written.push(change)
    }
  } catch {
    let rollbackFailed = false
    for (const { key, previous } of written.reverse()) {
      try {
        write(key, previous)
      } catch {
        rollbackFailed = true
      }
    }
    if (rollbackFailed) {
      throw new Error('The browser could not store the backup, and rollback failed. Your data may have changed.')
    }
    throw new Error('The browser could not store the backup. Your existing data is unchanged.')
  }
}
