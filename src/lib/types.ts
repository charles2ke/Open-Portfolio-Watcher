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
}

export interface Quote {
  symbol: string
  price: number
  previousClose: number
  changePercent: number
  currency: string
  series: number[]
  /** Whether the price came from a configured market data source. */
  available?: boolean
}

export interface TriggeredAlert {
  symbol: string
  direction: 'dip' | 'rise'
  changePercent: number
  threshold: number
  channels: AlertChannel[]
  destinations: string[]
}

export type Theme = 'light' | 'dark'
