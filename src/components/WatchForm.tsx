import { useMemo, useState } from 'react'
import { ALERT_CHANNELS, CHANNEL_LABELS, needsEmail, needsPhone } from '../lib/alerts'
import { DEFAULT_COOLDOWN_MINUTES } from '../lib/alertHygiene'
import { suggestTickers } from '../lib/tickers'
import type { TickerInfo } from '../lib/tickers'
import { toggleChannel, validateDraft } from '../lib/watchlist'
import type { WatchDraft } from '../lib/watchlist'
import type { AlertChannel, Watch } from '../lib/types'

interface Props {
  watches: Watch[]
  onAdd: (draft: WatchDraft) => void
}

const EMPTY: WatchDraft = {
  symbol: '',
  dipPercent: 5,
  risePercent: 5,
  channels: ['email'],
  email: '',
  phone: '',
}

export function WatchForm({ watches, onAdd }: Props) {
  const [draft, setDraft] = useState<WatchDraft>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [suggestionsOpen, setSuggestionsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const suggestions = useMemo(
    () =>
      suggestTickers(
        draft.symbol,
        watches.map((watch) => watch.symbol),
      ),
    [draft.symbol, watches],
  )
  const showSuggestions = suggestionsOpen && suggestions.length > 0

  const update = <K extends keyof WatchDraft>(key: K, value: WatchDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }))
  }

  const closeSuggestions = () => {
    setSuggestionsOpen(false)
    setActiveIndex(-1)
  }

  const chooseSuggestion = (ticker: TickerInfo) => {
    update('symbol', ticker.symbol)
    closeSuggestions()
  }

  const handleSymbolKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.length === 0) return
      event.preventDefault()
      setSuggestionsOpen(true)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((current) =>
        current === -1 && step === -1
          ? suggestions.length - 1
          : (current + step + suggestions.length) % suggestions.length,
      )
    } else if (event.key === 'Enter' && showSuggestions && activeIndex >= 0) {
      event.preventDefault()
      chooseSuggestion(suggestions[activeIndex])
    } else if (event.key === 'Escape' && showSuggestions) {
      event.preventDefault()
      closeSuggestions()
    }
  }

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    closeSuggestions()
    const validationError = validateDraft(draft, watches)
    if (validationError) {
      setError(validationError)
      return
    }
    setError(null)
    onAdd(draft)
    setDraft(EMPTY)
  }

  return (
    <form
      className="card watch-form"
      onSubmit={handleSubmit}
      noValidate
      aria-labelledby="watch-form-title"
    >
      <h2 id="watch-form-title">Add a ticker</h2>

      <div className="field ticker-combobox">
        <label htmlFor="watch-symbol">Ticker symbol</label>
        <input
          id="watch-symbol"
          name="symbol"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showSuggestions}
          aria-controls="watch-symbol-suggestions"
          aria-activedescendant={
            showSuggestions && activeIndex >= 0 ? `watch-symbol-option-${activeIndex}` : undefined
          }
          value={draft.symbol}
          placeholder="MSFT or Microsoft"
          autoComplete="off"
          onChange={(event) => {
            update('symbol', event.target.value)
            setSuggestionsOpen(true)
            setActiveIndex(-1)
          }}
          onKeyDown={handleSymbolKeyDown}
          onBlur={closeSuggestions}
        />
        <ul
          id="watch-symbol-suggestions"
          role="listbox"
          aria-label="Ticker suggestions"
          className="ticker-combobox__list"
          hidden={!showSuggestions}
        >
          {showSuggestions
            ? suggestions.map((ticker, index) => (
                <li
                  key={ticker.symbol}
                  id={`watch-symbol-option-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className="ticker-combobox__option"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseSuggestion(ticker)}
                >
                  <strong>{ticker.symbol}</strong>{' '}
                  <span>{ticker.name}</span>
                </li>
              ))
            : null}
        </ul>
      </div>

      <div className="field-row">
        <label className="field">
          <span>Alert on dip %</span>
          <input
            name="dipPercent"
            type="number"
            min="0"
            step="0.1"
            value={draft.dipPercent}
            onChange={(event) => update('dipPercent', Number(event.target.value))}
          />
        </label>
        <label className="field">
          <span>Alert on rise %</span>
          <input
            name="risePercent"
            type="number"
            min="0"
            step="0.1"
            value={draft.risePercent}
            onChange={(event) => update('risePercent', Number(event.target.value))}
          />
        </label>
      </div>

      <fieldset className="field">
        <legend>Alert channels</legend>
        <div className="chips">
          {ALERT_CHANNELS.map((channel: AlertChannel) => (
            <label key={channel} className="chip">
              <input
                type="checkbox"
                checked={draft.channels.includes(channel)}
                onChange={() => update('channels', toggleChannel(draft.channels, channel))}
              />
              <span>{CHANNEL_LABELS[channel]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {needsEmail(draft.channels) ? (
        <label className="field">
          <span>Email address</span>
          <input
            name="email"
            type="email"
            value={draft.email}
            placeholder="you@example.com"
            autoComplete="email"
            onChange={(event) => update('email', event.target.value)}
          />
        </label>
      ) : null}

      {needsPhone(draft.channels) ? (
        <label className="field">
          <span>Phone number</span>
          <input
            name="phone"
            type="tel"
            value={draft.phone}
            placeholder="+15551234567"
            autoComplete="tel"
            onChange={(event) => update('phone', event.target.value)}
          />
        </label>
      ) : null}

      <details className="watch-form__more">
        <summary>Price targets, cooldown and quiet hours</summary>
        <div className="field-row">
          <label className="field">
            <span>Price at or below</span>
            <input
              name="targetBelow"
              type="number"
              min="0"
              step="any"
              value={draft.targetBelow ?? ''}
              onChange={(event) => update('targetBelow', event.target.value === '' ? undefined : Number(event.target.value))}
            />
          </label>
          <label className="field">
            <span>Price at or above</span>
            <input
              name="targetAbove"
              type="number"
              min="0"
              step="any"
              value={draft.targetAbove ?? ''}
              onChange={(event) => update('targetAbove', event.target.value === '' ? undefined : Number(event.target.value))}
            />
          </label>
        </div>
        <label className="field">
          <span>Cooldown (minutes)</span>
          <input
            name="cooldownMinutes"
            type="number"
            min="0"
            value={draft.cooldownMinutes ?? DEFAULT_COOLDOWN_MINUTES}
            onChange={(event) => update('cooldownMinutes', Number(event.target.value))}
          />
        </label>
        <div className="field-row">
          <label className="field">
            <span>Quiet from</span>
            <input
              name="quietStart"
              type="time"
              value={draft.quietStart ?? ''}
              onChange={(event) => update('quietStart', event.target.value)}
            />
          </label>
          <label className="field">
            <span>Quiet until</span>
            <input
              name="quietEnd"
              type="time"
              value={draft.quietEnd ?? ''}
              onChange={(event) => update('quietEnd', event.target.value)}
            />
          </label>
        </div>
      </details>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <button type="submit" className="btn btn--primary">
        Add to watchlist
      </button>
    </form>
  )
}
