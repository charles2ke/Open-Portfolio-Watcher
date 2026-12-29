export type Provider = 'microsoft' | 'google' | 'guest'

export interface User {
  id: string
  name: string
  email: string
  provider: Provider
}

export type AlertChannel = 'email' | 'sms' | 'whatsapp'

export interface Watch {
  id: string
  symbol: string
  /** Alert when the price drops by at least this percentage. */
  dipPercent: number
  /** Alert when the price rises by at least this percentage. */
  risePercent: number
  channels: AlertChannel[]
  /** Address used for email alerts. */
  email: string
  /** Phone number used for SMS and WhatsApp alerts. */
  phone: string
  /** Alert when the price is at or below this absolute value. */
  targetBelow?: number
  /** Alert when the price is at or above this absolute value. */
  targetAbove?: number
  /** Minimum minutes between two notifications for the same threshold. */
  cooldownMinutes?: number
  /** Local `HH:MM` times between which nothing is sent. */
  quietStart?: string
  quietEnd?: string
}

export interface Quote {
  symbol: string
  price: number
  previousClose: number
  changePercent: number
  currency: string
  series: number[]
  /** `YYYY-MM-DD` the provider observed the price; absent when it does not say. */
  asOf?: string
  /** True when the provider did not state a currency and `currency` is only a default. */
  currencyAssumed?: boolean
  /** Set when the configured provider failed and this is not a current price. */
  fallback?: string
}

export interface TriggeredAlert {
  symbol: string
  direction: 'dip' | 'rise'
  changePercent: number
  threshold: number
  /** Set when an absolute price target, not a percentage, was crossed. */
  target?: { price: number; currency: string; currencyAssumed?: boolean }
  channels: AlertChannel[]
  destinations: string[]
}

export type Theme = 'light' | 'dark'
