import { Sparkline } from './Sparkline'
import { CHANNEL_LABELS, evaluateWatches } from '../lib/alerts'
import { DEFAULT_COOLDOWN_MINUTES } from '../lib/alertHygiene'
import { alertKey } from '../lib/notifications'
import type { AlertDelivery } from '../lib/notifications'
import type { Quote, TriggeredAlert, Watch } from '../lib/types'

interface Props {
  watch: Watch
  quote?: Quote
  deliveries?: Record<string, AlertDelivery>
  onRemove: (id: string) => void
}

/** Says "sent" only when the relay accepted the alert. */
function alertText(alert: TriggeredAlert, delivery: AlertDelivery | undefined): string {
  const name = `${alert.direction === 'dip' ? 'Dip' : 'Rise'}${alert.target ? ' target' : ''}`
  if (delivery?.status === 'sent') return `${name} alert sent to ${alert.destinations.join(', ')}`
  return delivery ? `${name} threshold crossed. ${delivery.detail}` : `${name} threshold crossed.`
}

export function TickerCard({ watch, quote, deliveries = {}, onRemove }: Props) {
  const alerts = evaluateWatches([watch], { [watch.symbol]: quote })
  const positive = (quote?.changePercent ?? 0) >= 0

  return (
    <article className="card ticker" data-testid={`ticker-${watch.symbol}`}>
      <div className="ticker__head">
        <div>
          <h3 className="ticker__symbol">{watch.symbol}</h3>
          <p className="ticker__meta">
            Dip {watch.dipPercent}% · Rise {watch.risePercent}%
          </p>
          <p className="ticker__meta">
            {watch.targetBelow ? `At or below ${watch.targetBelow} · ` : ''}
            {watch.targetAbove ? `At or above ${watch.targetAbove} · ` : ''}
            Cooldown {watch.cooldownMinutes ?? DEFAULT_COOLDOWN_MINUTES} min
            {watch.quietStart ? ` · Quiet ${watch.quietStart}–${watch.quietEnd}` : ''}
          </p>
        </div>
        <button
          type="button"
          className="btn btn--icon btn--danger"
          aria-label={`Remove ${watch.symbol} from watchlist`}
          onClick={() => onRemove(watch.id)}
        >
          ✕
        </button>
      </div>

      {quote ? (
        <>
          <div className="ticker__price">
            <span className="ticker__value">
              {quote.price.toFixed(2)} <small>{quote.currency}</small>
            </span>
            <span className={`ticker__change ${positive ? 'is-up' : 'is-down'}`}>
              {positive ? '▲' : '▼'} {Math.abs(quote.changePercent).toFixed(2)}%
            </span>
          </div>
          {quote.fallback ? <p className="ticker__meta">{quote.fallback} Alerts are paused.</p> : null}
          <Sparkline
            series={quote.series}
            positive={positive}
            label={`${watch.symbol} price movement`}
          />
        </>
      ) : (
        <p className="ticker__loading">Loading quote…</p>
      )}

      <ul className="ticker__channels">
        {watch.channels.map((channel) => (
          <li key={channel}>{CHANNEL_LABELS[channel]}</li>
        ))}
      </ul>

      {alerts.map((alert) => (
        <p key={alertKey(alert)} className={`ticker__alert is-${alert.direction}`} role="status">
          {alertText(alert, deliveries[alertKey(alert)])}
        </p>
      ))}
    </article>
  )
}
