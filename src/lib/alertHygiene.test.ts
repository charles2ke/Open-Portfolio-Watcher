import { describe, expect, it, vi } from 'vitest'
import { evaluateWatches } from './alerts'
import { forgetWatch, inQuietHours, loadAlertState, planAlerts, saveAlertState } from './alertHygiene'
import type { AlertState } from './alertHygiene'
import { STORAGE_KEYS } from './storage'
import type { Quote, Watch } from './types'

const watch: Watch = {
  id: 'w1',
  symbol: 'MSFT',
  dipPercent: 5,
  risePercent: 5,
  channels: ['email'],
  email: 'ada@example.com',
  phone: '',
}

const quote = (changePercent: number): Quote => ({
  symbol: 'MSFT',
  price: 100 + changePercent,
  previousClose: 100,
  changePercent,
  currency: 'USD',
  series: [100],
})

const at = (time: string) => new Date(`2026-01-05T${time}:00`)

/** Replays price moves through the planner and returns what was sent at each step. */
function replay(target: Watch, steps: [time: string, change: number][]) {
  let state: AlertState = {}
  return steps.map(([time, change]) => {
    const quotes = { MSFT: quote(change) }
    const plan = planAlerts([target], evaluateWatches([target], quotes), quotes, state, at(time))
    state = plan.state
    return plan.send.length > 0 ? 'sent' : ([...plan.held, ...plan.notified][0]?.detail.split(' ')[0] ?? 'quiet')
  })
}

describe('planAlerts', () => {
  it('sends repeated crossings once inside the cooldown and again after it', () => {
    expect(
      replay(watch, [
        ['10:00', -6],
        ['10:01', -7],
        ['10:02', -1],
        ['10:03', -6],
        ['10:30', -1],
        ['10:59', -6],
        ['11:00', -6],
      ]),
    ).toEqual(['sent', 'Already', 'quiet', 'Cooling', 'quiet', 'Cooling', 'sent'])
  })

  it('ignores stale and simulated prices, so they neither alert nor re-arm', () => {
    const sent: AlertState = { 'MSFT:dip:5': { lastSentAt: 0, armed: false } }
    const crossed = { MSFT: { ...quote(-9), fallback: 'Stale' } }
    const inside = { MSFT: { ...quote(0), fallback: 'Stale' } }
    expect(evaluateWatches([watch], crossed)).toEqual([])
    expect(planAlerts([watch], [], inside, sent, at('10:00')).state).toEqual(sent)
  })

  it('does not re-send while the price stays outside the threshold', () => {
    expect(replay({ ...watch, cooldownMinutes: 0 }, [['10:00', -6], ['15:00', -6]])).toEqual([
      'sent',
      'Already',
    ])
  })

  it('sends once when another open tab watches different symbols', () => {
    const other = { ...watch, id: 'w2', symbol: 'AAPL' }
    const quotes = { MSFT: quote(-6), AAPL: { ...quote(0), symbol: 'AAPL' } }
    let state: AlertState = {}
    let sent = 0
    for (const minute of ['00', '01', '02']) {
      for (const tab of [[watch, other], [other]]) {
        const plan = planAlerts(tab, evaluateWatches(tab, quotes), quotes, state, at(`10:${minute}`))
        state = plan.state
        sent += plan.send.length
      }
    }
    expect(sent).toBe(1)
  })

  it('delays an alert until quiet hours end', () => {
    const quiet = { ...watch, quietStart: '22:00', quietEnd: '07:00' }
    expect(replay(quiet, [['06:59', -6], ['07:00', -6]])).toEqual(['Quiet', 'sent'])
  })

  it('keeps state without a quote and drops it only when the watch is removed', () => {
    const state = { 'MSFT:dip:5': { lastSentAt: 1, armed: false } }
    expect(planAlerts([watch], [], {}, state, at('10:00')).state).toEqual(state)
    expect(planAlerts([], [], {}, state, at('10:00')).state).toEqual(state)
    expect(forgetWatch({ ...state, 'AAPL:dip:5': state['MSFT:dip:5'] }, watch)).toEqual({ 'AAPL:dip:5': state['MSFT:dip:5'] })
  })
})

describe('inQuietHours', () => {
  it('handles same-day and overnight ranges', () => {
    expect(inQuietHours(watch, at('12:00'))).toBe(false)
    const lunch = { ...watch, quietStart: '12:00', quietEnd: '13:00' }
    expect(inQuietHours(lunch, at('12:30'))).toBe(true)
    expect(inQuietHours(lunch, at('13:00'))).toBe(false)
    expect(inQuietHours(lunch, at('11:59'))).toBe(false)
    const night = { ...watch, quietStart: '22:00', quietEnd: '07:00' }
    expect(inQuietHours(night, at('23:00'))).toBe(true)
    expect(inQuietHours(night, at('03:00'))).toBe(true)
    expect(inQuietHours(night, at('12:00'))).toBe(false)
  })
})

describe('alert state storage', () => {
  it('round-trips and falls back to memory', () => {
    const memory = { a: { lastSentAt: 1, armed: true } }
    expect(loadAlertState(memory)).toBe(memory)
    saveAlertState({ b: { lastSentAt: 2, armed: false } })
    expect(loadAlertState(memory)).toEqual({ b: { lastSentAt: 2, armed: false } })
    localStorage.setItem(STORAGE_KEYS.alertState, 'null')
    expect(loadAlertState(memory)).toBe(memory)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadAlertState(memory)).toBe(memory)
    vi.restoreAllMocks()
  })
})
