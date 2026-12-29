import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MODULES, type ModuleId } from './modules'
import { GlobalSearch } from './GlobalSearch'
import { AccountsView } from './AccountsView'
import { DashboardView } from './DashboardView'
import { DiscoverView } from './DiscoverView'
import { CompanyView } from './CompanyView'
import { ProviderCompanyView } from './ProviderCompanyView'
import { PortfolioView } from './PortfolioView'
import { MacroView } from './MacroView'
import { WatchlistsView } from './WatchlistsView'
import { ReportsView } from './ReportsView'
import { SettingsView } from './SettingsView'
import { resolveFundamentalsSource } from '../fundamentalsProviders'
import { buildHoldings } from '../risk'
import { baseCurrency } from '../ledger'
import { defaultRules, evaluateRules, type AlertRule } from '../researchAlerts'
import { createReport } from '../reports'
import { AS_OF, getCompany } from '../universe'
import { MACRO_SERIES } from '../macro'
import {
  defaultPortfolio,
  defaultWatchlists,
  loadPortfolios,
  loadProfile,
  loadReports,
  loadRules,
  loadScreens,
  loadWatchlists,
  savePortfolios,
  saveProfile,
  saveReports,
  saveRules,
  saveScreens,
  saveWatchlists,
  selectPortfolio,
} from '../store'
import type { SavedScreen } from '../screener'
import type { InvestorProfile, Portfolio, ResearchReport, ResearchWatchlist } from '../types'

/** The research platform shell: navigation, global search and every module. */
export function ResearchWorkspace({
  alertsSlot,
  initialModule = 'alerts',
  onRestored,
}: {
  alertsSlot: ReactNode
  initialModule?: ModuleId
  /** Called after a backup replaced the stored data, so the app can reload it. */
  onRestored: () => void
}) {
  const [module, setModule] = useState<ModuleId>(initialModule)
  const [source] = useState(() => resolveFundamentalsSource(import.meta.env as Record<string, string | undefined>))
  const [lookup, setLookup] = useState<string | null>(null)
  const [ticker, setTicker] = useState<string | null>(null)
  const [portfolios, setPortfolios] = useState<Portfolio[]>(() => {
    const stored = loadPortfolios()
    return stored.length > 0 ? stored : [defaultPortfolio()]
  })
  const [portfolioId, setPortfolioId] = useState<string>(() => portfolios[0].id)
  const [watchlists, setWatchlists] = useState<ResearchWatchlist[]>(() => {
    const stored = loadWatchlists()
    return stored.length > 0 ? stored : defaultWatchlists()
  })
  const [reports, setReports] = useState<ResearchReport[]>(() => loadReports())
  const [screens, setScreens] = useState<SavedScreen[]>(() => loadScreens())
  const [unsaved, setUnsaved] = useState(false)
  const [profile, setProfile] = useState<InvestorProfile>(() => loadProfile())

  const portfolio = selectPortfolio(portfolios, portfolioId)

  const [rules, setRules] = useState<AlertRule[]>(() =>
    loadRules(defaultRules(portfolio.positions.map((position) => position.ticker))),
  )

  // Opening a module or a company replaces the whole view: start it at the top
  // instead of leaving the reader stranded mid-page at the previous offset.
  useEffect(() => {
    globalThis.scrollTo(0, 0)
  }, [module, ticker, lookup])

  // Only the write itself reveals whether storage is full.
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => setUnsaved(!savePortfolios(portfolios)), [portfolios])
  useEffect(() => saveWatchlists(watchlists), [watchlists])
  useEffect(() => saveReports(reports), [reports])
  useEffect(() => saveScreens(screens), [screens])
  useEffect(() => saveProfile(profile), [profile])
  useEffect(() => saveRules(rules), [rules])

  const alerts = useMemo(() => {
    const holdings = buildHoldings(portfolio.positions, portfolio.cash, baseCurrency(portfolio)).map((holding) => ({
      ticker: holding.ticker,
      weight: holding.weight,
    }))
    return evaluateRules(rules, { today: AS_OF, holdings })
  }, [rules, portfolio])

  function openCompany(next: string) {
    setTicker(next)
    setLookup(null)
    setModule('company')
  }

  function savePortfolio(next: Portfolio) {
    setPortfolios((current) =>
      current.some((entry) => entry.id === next.id)
        ? current.map((entry) => (entry.id === next.id ? next : entry))
        : [...current, next],
    )
    setPortfolioId(next.id)
  }

  function undoPortfolio(id: string, previous: Portfolio | undefined) {
    setPortfolios((current) =>
      previous
        ? current.map((entry) => (entry.id === id ? previous : entry))
        : current.filter((entry) => entry.id !== id),
    )
  }

  function addToWatchlist(watchlistId: string, symbol: string) {
    setWatchlists((current) =>
      current.map((watchlist) =>
        watchlist.id === watchlistId && !watchlist.tickers.includes(symbol)
          ? { ...watchlist, tickers: [...watchlist.tickers, symbol] }
          : watchlist,
      ),
    )
  }

  function saveReport(
    moduleName: string,
    reportTicker: string | null,
    assumptions: Record<string, number | string | null>,
    snapshot: Record<string, number | string | null>,
  ) {
    const company = reportTicker === null ? undefined : getCompany(reportTicker)
    setReports((current) => [
      createReport({
        id: `report-${Date.now()}`,
        title: reportTicker === null ? moduleName : `${reportTicker} · ${moduleName}`,
        module: moduleName,
        ticker: reportTicker,
        createdAt: new Date().toISOString(),
        assumptions,
        snapshot,
        sources: company ? [company.provenance] : [MACRO_SERIES[0].provenance],
      }),
      ...current,
    ])
  }

  return (
    <div className="workspace">
      <nav className="workspace__nav" aria-label="Research modules">
        <ul>
          {MODULES.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                className={`workspace__nav-item ${module === entry.id ? 'is-active' : ''}`}
                aria-current={module === entry.id ? 'page' : undefined}
                onClick={() => setModule(entry.id)}
              >
                {entry.label}
              </button>
            </li>
          ))}
        </ul>
        <label className="workspace__portfolio">
          Portfolio
          <select value={portfolio.id} onChange={(event) => setPortfolioId(event.target.value)}>
            {portfolios.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => {
            const created = { ...defaultPortfolio(), id: `pf-${Date.now()}`, name: `Portfolio ${portfolios.length + 1}`, positions: [], transactions: [] }
            setPortfolios((current) => [...current, created])
            setPortfolioId(created.id)
          }}
        >
          New portfolio
        </button>
      </nav>

      <main className="workspace__main">
        {unsaved ? (
          <p className="form-error" role="alert">
            Your portfolio changes could not be saved: this browser’s storage is full or blocked. They will be lost when
            you close or reload this page. A backup will not include them.
          </p>
        ) : null}
        <GlobalSearch
          onSelect={openCompany}
          lookup={
            source
              ? {
                  label: source.label,
                  onLookup: (symbol) => {
                    setLookup(symbol)
                    setModule('company')
                  },
                }
              : undefined
          }
        />
        <h2 className="workspace__title">{MODULES.find((entry) => entry.id === module)?.label}</h2>

        {module === 'dashboard' ? (
          <DashboardView
            portfolio={portfolio}
            watchlists={watchlists}
            reports={reports}
            screens={screens}
            alerts={alerts}
            onOpenCompany={openCompany}
            onNavigate={setModule}
          />
        ) : null}
        {module === 'discover' ? (
          <DiscoverView
            screens={screens}
            watchlists={watchlists}
            onSaveScreen={(saved) => setScreens((current) => [saved, ...current])}
            onDeleteScreen={(id) => setScreens((current) => current.filter((entry) => entry.id !== id))}
            onAddToWatchlist={addToWatchlist}
            onOpenCompany={openCompany}
          />
        ) : null}
        {module === 'company' && lookup && source ? (
          <ProviderCompanyView key={lookup} symbol={lookup} source={source} />
        ) : null}
        {module === 'company' && !lookup ? (
          <CompanyView
            ticker={ticker}
            watchlists={watchlists}
            onAddToWatchlist={addToWatchlist}
            onSaveReport={saveReport}
          />
        ) : null}
        {module === 'portfolio' ? (
          <PortfolioView
            portfolio={portfolio}
            profile={profile}
            onChangePortfolio={savePortfolio}
            onChangeProfile={setProfile}
            onOpenCompany={openCompany}
            onSaveReport={saveReport}
          />
        ) : null}
        {module === 'accounts' ? (
          <AccountsView
            portfolio={portfolio}
            portfolios={portfolios}
            onSave={savePortfolio}
            onUndo={undoPortfolio}
          />
        ) : null}
        {module === 'macro' ? <MacroView portfolio={portfolio} /> : null}
        {module === 'watchlists' ? (
          <WatchlistsView
            watchlists={watchlists}
            alerts={alerts}
            onChange={setWatchlists}
            onOpenCompany={openCompany}
          />
        ) : null}
        {module === 'reports' ? (
          <ReportsView
            reports={reports}
            onDelete={(id) => setReports((current) => current.filter((entry) => entry.id !== id))}
          />
        ) : null}
        {module === 'alerts' ? alertsSlot : null}
        {module === 'settings' ? (
          <SettingsView rules={rules} alerts={alerts} onChangeRules={setRules} onRestored={onRestored} />
        ) : null}
      </main>
    </div>
  )
}
