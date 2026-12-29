import { STORAGE_KEYS, readJSON, writeJSON } from './storage'
import { alertKey, watchAlertKeys } from './notifications'
import type { AlertDelivery } from './notifications'
import type { Quote, TriggeredAlert, Watch } from './types'

/** Minutes between two relay POSTs for the same threshold unless the watch overrides it. */
export const DEFAULT_COOLDOWN_MINUTES = 60

const MINUTE_MS = 60_000

export interface AlertStateEntry {
  /** When the alert was last handed to the relay (epoch milliseconds). */
  lastSentAt: number
  /** True once the price has come back inside the threshold since then. */
  armed: boolean
}

export type AlertState = Record<string, AlertStateEntry>

export interface AlertPlan {
  /** Alerts that may leave the browser now. */
  send: TriggeredAlert[]
  /** Crossed thresholds that are deliberately not sent, with the reason. */
  held: AlertDelivery[]
  /** Crossed thresholds that were already sent and have not re-armed. */
  notified: AlertDelivery[]
  state: AlertState
}

function minutesOfDay(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

/** True when the local time falls in the watch's quiet hours, which may span midnight. */
export function inQuietHours(watch: Watch, now: Date): boolean {
  if (!watch.quietStart || !watch.quietEnd) return false
  const start = minutesOfDay(watch.quietStart)
  const end = minutesOfDay(watch.quietEnd)
  const current = now.getHours() * 60 + now.getMinutes()
  if (start <= end) return current >= start && current < end
  return current >= start || current < end
}

/**
 * Decides which crossed thresholds are sent. A threshold is sent once, then
 * stays silent until the price has returned inside it *and* the cooldown has
 * passed. Quiet hours delay an alert: it is sent when they end if the
 * threshold is still crossed.
 */
export function planAlerts(
  watches: Watch[],
  alerts: TriggeredAlert[],
  quotes: Record<string, Quote | undefined>,
  previous: AlertState,
  now: Date,
): AlertPlan {
  const send: TriggeredAlert[] = []
  const held: AlertDelivery[] = []
  const notified: AlertDelivery[] = []
  // Another tab may be watching other symbols, so its entries are kept.
  const state: AlertState = { ...previous }
  const active = new Map(alerts.map((alert) => [alertKey(alert), alert]))

  for (const watch of watches) {
    const cooldownMs = (watch.cooldownMinutes ?? DEFAULT_COOLDOWN_MINUTES) * MINUTE_MS
    const quote = quotes[watch.symbol]
    for (const key of watchAlertKeys(watch)) {
      const entry = previous[key] as AlertStateEntry | undefined
      const alert = active.get(key)
      if (!alert) {
        if (entry) state[key] = { ...entry, armed: entry.armed || (quote !== undefined && !quote.fallback) }
        continue
      }
      const hold = (list: AlertDelivery[], detail: string) => {
        list.push({ key, status: 'held', detail })
      }
      if (entry && !entry.armed) {
        hold(notified, `Already notified at ${new Date(entry.lastSentAt).toLocaleString()}; re-arms when the price returns inside the threshold.`)
      } else if (entry && now.getTime() - entry.lastSentAt < cooldownMs) {
        hold(held, `Cooling down until ${new Date(entry.lastSentAt + cooldownMs).toLocaleString()}.`)
      } else if (inQuietHours(watch, now)) {
        hold(held, `Quiet hours until ${watch.quietEnd}.`)
      } else {
        state[key] = { lastSentAt: now.getTime(), armed: false }
        send.push(alert)
      }
    }
  }
  return { send, held, notified, state }
}

/** Drops the state of a removed watch, so adding it again starts afresh. */
export function forgetWatch(state: AlertState, watch: Watch): AlertState {
  const keys = watchAlertKeys(watch)
  return Object.fromEntries(Object.entries(state).filter(([key]) => !keys.includes(key)))
}

/** `fallback` keeps de-duplication working when localStorage is unavailable. */
export function loadAlertState(fallback: AlertState): AlertState {
  const stored = readJSON<AlertState | null>(STORAGE_KEYS.alertState, fallback)
  return stored !== null && typeof stored === 'object' ? stored : fallback
}

export function saveAlertState(state: AlertState): void {
  writeJSON(STORAGE_KEYS.alertState, state)
}
