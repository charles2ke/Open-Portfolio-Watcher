import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertsPanel } from './components/AlertsPanel'
import { ResearchWorkspace } from './research/ui/ResearchWorkspace'
import { Header } from './components/Header'
import { LoginScreen } from './components/LoginScreen'
import { SetupPage } from './components/SetupPage'
import { TickerCard } from './components/TickerCard'
import { WatchForm } from './components/WatchForm'
import { completeSignIn, loadUser, signIn, signOut } from './lib/auth'
import { evaluateWatches } from './lib/alerts'
import { forgetWatch, loadAlertState, planAlerts, saveAlertState } from './lib/alertHygiene'
import type { AlertState } from './lib/alertHygiene'
import { deliverAlerts } from './lib/notifications'
import { fetchQuote } from './lib/market'
import { applyTheme, initialTheme, nextTheme } from './lib/theme'
import { createWatch, loadWatches, removeWatch, saveWatches } from './lib/watchlist'
import { newId } from './lib/ids'
import { navigate } from './lib/navigation'
import type { WatchDraft } from './lib/watchlist'
import type { AlertDelivery } from './lib/notifications'
import type { Provider, Quote, Theme, User, Watch } from './lib/types'

const REFRESH_MS = 15000

export default function App() {
  const [user, setUser] = useState<User | null>(
    () => completeSignIn(globalThis.location.hash) ?? loadUser(),
  )
  const [watches, setWatches] = useState<Watch[]>(() => loadWatches())
  const [quotes, setQuotes] = useState<Record<string, Quote>>({})
  const [theme, setTheme] = useState<Theme>(() => initialTheme())
  const [tick, setTick] = useState(0)
  const [setupComplete, setSetupComplete] = useState(watches.length > 0)
  const [deliveries, setDeliveries] = useState<Record<string, AlertDelivery>>({})
  const alertState = useRef<AlertState>({})
  const session = useRef(0)
  const [restored, setRestored] = useState(0)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    // Never re-create the store after sign-out: it holds alert destinations.
    if (user) saveWatches(watches)
  }, [user, watches])

  useEffect(() => {
    if (!user || watches.length === 0) return
    let cancelled = false
    const startedIn = session.current
    const isActive = () => !cancelled && session.current === startedIn && loadUser() !== null
    void Promise.all(watches.map((watch) => fetchQuote(watch.symbol, tick, isActive))).then((results) => {
      if (cancelled) return
      setQuotes((current) => {
        const next = { ...current }
        for (const quote of results) next[quote.symbol] = quote
        return next
      })
    })
    return () => {
      cancelled = true
    }
  }, [user, watches, tick])

  useEffect(() => {
    const timer = globalThis.setInterval(() => setTick((value) => value + 1), REFRESH_MS)
    return () => globalThis.clearInterval(timer)
  }, [])

  const handleSignIn = useCallback((provider: Provider) => {
    const signedIn = signIn(provider, navigate)
    if (signedIn) setUser(signedIn)
  }, [])

  const handleSignOut = useCallback(() => {
    signOut()
    setUser(null)
    setWatches([])
    setQuotes({})
    setDeliveries({})
    setSetupComplete(false)
    setRestored(0)
    alertState.current = {}
    session.current += 1
  }, [])

  const handleRestored = useCallback(() => {
    session.current += 1
    alertState.current = {}
    setWatches(loadWatches())
    setQuotes({})
    setTheme(initialTheme())
    setDeliveries({})
    // Remounts the workspace so that every module reads the restored data.
    setRestored((value) => value + 1)
  }, [])

  const handleSetupComplete = useCallback(() => {
    setSetupComplete(true)
  }, [])

  const handleAdd = useCallback((draft: WatchDraft) => {
    setWatches((current) => [...current, createWatch(draft, newId())])
  }, [])

  const handleRemove = useCallback(
    (id: string) => {
      const removed = watches.filter((entry) => entry.id === id)
      for (const watch of removed) {
        alertState.current = forgetWatch(loadAlertState(alertState.current), watch)
        saveAlertState(alertState.current)
      }
      setWatches((current) => removeWatch(current, id))
      setQuotes((current) => {
        const next = { ...current }
        for (const watch of removed) delete next[watch.symbol]
        return next
      })
    },
    [watches],
  )

  const alerts = useMemo(() => evaluateWatches(watches, quotes), [watches, quotes])

  useEffect(() => {
    if (!user) return
    const startedIn = session.current
    const record = (results: AlertDelivery[], replace: boolean) => {
      if (results.length === 0) return
      setDeliveries((current) => {
        const next = { ...current }
        for (const result of results) if (replace || !next[result.key]) next[result.key] = result
        return next
      })
    }
    // Read from storage each time so a reload or a second tab does not send twice.
    const plan = planAlerts(watches, alerts, quotes, loadAlertState(alertState.current), new Date())
    alertState.current = plan.state
    saveAlertState(plan.state)
    record(plan.held, true)
    // Keep showing "Sent" or "Failed" when this session already knows the outcome.
    record(plan.notified, false)
    void deliverAlerts(
      plan.send,
      new Set(),
      import.meta.env as Record<string, string | undefined>,
    ).then((results) => {
      if (session.current === startedIn) record(results, true)
    })
  }, [user, watches, quotes, alerts])

  if (!user) return <LoginScreen onSignIn={handleSignIn} />

  if (!setupComplete) return <SetupPage onComplete={handleSetupComplete} />

  return (
    <div className="app">
      <Header
        user={user}
        theme={theme}
        onToggleTheme={() => setTheme((current) => nextTheme(current))}
        onSignOut={handleSignOut}
      />
      {restored > 0 ? (
        <p className="status" role="status">
          Backup restored.
        </p>
      ) : null}
      <ResearchWorkspace
        key={restored}
        initialModule={restored > 0 ? 'settings' : undefined}
        onRestored={handleRestored}
        alertsSlot={
          <div className="layout">
            <div className="layout__side">
              <WatchForm watches={watches} onAdd={handleAdd} />
              <AlertsPanel alerts={alerts} deliveries={deliveries} />
            </div>
            <section className="layout__main" aria-labelledby="watchlist-title">
              <h2 id="watchlist-title">Your watchlist</h2>
              {watches.length === 0 ? (
                <p className="empty" data-testid="watchlist-empty">
                  Add a ticker symbol to start watching price movements.
                </p>
              ) : (
                <div className="grid">
                  {watches.map((watch) => (
                    <TickerCard
                      key={watch.id}
                      watch={watch}
                      quote={quotes[watch.symbol]}
                      deliveries={deliveries}
                      onRemove={handleRemove}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        }
      />
    </div>
  )
}
