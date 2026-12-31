import { useState } from 'react'
import {
  collectBackup,
  decryptBackup,
  describeBackup,
  encryptBackup,
  MAX_BACKUP_BYTES,
  MIN_PASSPHRASE_LENGTH,
  restoreBackup,
} from '../backup'
import { downloadText } from '../download'
import { InputField } from './fields'
import { Disclaimer, Panel } from './primitives'
import type { BackupData } from '../backup'

/** Encrypted export and restore of everything the user created in the app. */
export function BackupPanel({ onRestored }: { onRestored: () => void }) {
  const [passphrase, setPassphrase] = useState('')
  const [repeat, setRepeat] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [openWith, setOpenWith] = useState('')
  const [pending, setPending] = useState<BackupData | null>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  /** Runs one operation at a time and shows its result or its failure. */
  async function run(action: () => Promise<string>) {
    setBusy(true)
    setStatus('')
    setError('')
    try {
      setStatus(await action())
    } catch (problem) {
      setError((problem as Error).message)
    }
    setBusy(false)
  }

  async function exportBackup(): Promise<string> {
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`)
    }
    if (passphrase !== repeat) throw new Error('The passphrases do not match.')
    const now = new Date().toISOString()
    const contents = await encryptBackup(collectBackup(), passphrase, now)
    if (!downloadText(`portfolio-watcher-${now.slice(0, 10)}.backup.json`, 'application/json', contents)) {
      throw new Error('Export is unavailable in this environment.')
    }
    setPassphrase('')
    setRepeat('')
    return 'Backup exported. Keep the passphrase safe: it cannot be recovered.'
  }

  async function openBackup(source: File): Promise<string> {
    if (source.size > MAX_BACKUP_BYTES) throw new Error('This file is too large to be a backup.')
    setPending(await decryptBackup(await source.text(), openWith))
    return 'Backup opened. Review it, then restore.'
  }

  async function restore(data: BackupData): Promise<string> {
    restoreBackup(data)
    onRestored()
    return 'Backup restored.'
  }

  return (
    <Panel title="Backup and restore" subtitle="Move your data to another device or keep a copy. Nothing is uploaded.">
      <div className="filters__row">
        <InputField label="New passphrase" type="password" value={passphrase} onChange={setPassphrase} />
        <InputField label="Repeat passphrase" type="password" value={repeat} onChange={setRepeat} />
        <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run(exportBackup)}>
          Export backup
        </button>
      </div>
      <div className="filters__row">
        <label>
          Backup file
          <input
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null)
              setPending(null)
            }}
          />
        </label>
        <InputField label="Backup passphrase" type="password" value={openWith} onChange={setOpenWith} />
        {file === null ? null : (
          <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void run(() => openBackup(file))}>
            Open backup
          </button>
        )}
      </div>
      {error === '' ? null : (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {status === '' ? null : (
        <p className="status" role="status">
          {status}
        </p>
      )}
      {pending === null ? null : (
        <div className="missing">
          <p>
            This backup has {describeBackup(pending)}. Restoring <strong>replaces</strong> your data in this browser.
          </p>
          <button type="button" className="btn btn--sm" onClick={() => void run(() => restore(pending))}>
            Replace my data with this backup
          </button>
        </div>
      )}
      <Disclaimer>
        The file is encrypted with your passphrase. It includes the email addresses and phone numbers on your price
        alerts. Sign-in details and API keys are not included. Logging out still clears the price-alert watchlist, so
        export first if you want to keep it.
      </Disclaimer>
    </Panel>
  )
}
