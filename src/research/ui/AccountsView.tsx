import { useState } from 'react'
import { localDate } from '../format'
import { baseCurrency } from '../ledger'
import { loadNetWorth, saveNetWorth } from '../store'
import { ActivityPanel } from './ActivityPanel'
import { ImportPanel } from './ImportPanel'
import { NetWorthPanel } from './NetWorthPanel'
import { PerformancePanel } from './PerformancePanel'
import { PlanningPanel } from './PlanningPanel'
import { Tabs } from './primitives'
import { TaxPanel } from './TaxPanel'
import type { NetWorthSettings } from '../netWorth'
import type { Portfolio } from '../types'

const TABS = [
  { id: 'import', label: 'Import' },
  { id: 'activity', label: 'Activity' },
  { id: 'tax', label: 'Tax report' },
  { id: 'performance', label: 'Performance' },
  { id: 'net-worth', label: 'Net worth' },
  { id: 'planning', label: 'Planning' },
]

interface Props {
  portfolio: Portfolio
  portfolios: Portfolio[]
  /** Replaces the account with the same id, or adds it. */
  onSave: (portfolio: Portfolio) => void
  /** Puts one account back as it was, or removes it when it did not exist. */
  onUndo: (id: string, previous: Portfolio | undefined) => void
}

/** Transaction history and everything derived from it. */
export function AccountsView({ portfolio, portfolios, onSave, onUndo }: Props) {
  const [tab, setTab] = useState('import')
  const [undo, setUndo] = useState<{ message: string; id: string; previous: Portfolio | undefined } | null>(null)
  const [settings, setSettings] = useState<NetWorthSettings>(() => loadNetWorth())
  const today = localDate()

  function apply(next: Portfolio, message: string) {
    setUndo({ message, id: next.id, previous: portfolios.find((entry) => entry.id === next.id) })
    onSave(next)
  }

  function changeSettings(next: NetWorthSettings): boolean {
    if (!saveNetWorth(next)) return false
    setSettings(next)
    return true
  }

  return (
    <div className="stack">
      <p className="panel__subtitle">
        Account: <strong>{portfolio.name}</strong> · {baseCurrency(portfolio)} · {portfolio.transactions.length}{' '}
        transactions
      </p>
      {undo === null ? null : (
        <p className="status" role="status">
          {undo.message}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              onUndo(undo.id, undo.previous)
              setUndo(null)
            }}
          >
            Undo
          </button>
        </p>
      )}
      <Tabs
        label="Account sections"
        tabs={TABS}
        active={tab}
        onSelect={(next) => {
          setTab(next)
          // Later edits, such as a saved price, would be lost by undoing an older change.
          setUndo(null)
        }}
      />
      {tab === 'import' ? (
        <ImportPanel key={`${portfolio.id}-${portfolio.transactions.length}`} portfolio={portfolio} onImport={apply} />
      ) : null}
      {tab === 'activity' ? <ActivityPanel portfolio={portfolio} today={today} onRecord={apply} /> : null}
      {tab === 'tax' ? <TaxPanel key={portfolio.id} portfolio={portfolio} /> : null}
      {tab === 'performance' ? <PerformancePanel portfolio={portfolio} settings={settings} today={today} /> : null}
      {tab === 'net-worth' ? (
        <NetWorthPanel
          key={portfolio.id}
          portfolio={portfolio}
          portfolios={portfolios}
          settings={settings}
          today={today}
          onChangeSettings={changeSettings}
          onChangePortfolio={onSave}
        />
      ) : null}
      {tab === 'planning' ? <PlanningPanel portfolio={portfolio} today={today} /> : null}
    </div>
  )
}
