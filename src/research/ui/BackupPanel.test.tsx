import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BackupPanel } from './BackupPanel'
import { collectBackup, encryptBackup, MAX_BACKUP_BYTES } from '../backup'
import { downloadText } from '../download'

vi.mock('../download', () => ({ downloadText: vi.fn(() => true) }))

const PASS = 'correct horse battery'
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))

afterEach(() => vi.clearAllMocks())

it('exports only with a confirmed, long passphrase', async () => {
  render(<BackupPanel onRestored={vi.fn()} />)
  fill('New passphrase', 'short')
  await click('Export backup')
  expect(await screen.findByRole('alert')).toHaveTextContent('at least 12')
  fill('New passphrase', PASS)
  await click('Export backup')
  expect(await screen.findByText('The passphrases do not match.')).toBeInTheDocument()
  fill('Repeat passphrase', PASS)
  vi.mocked(downloadText).mockReturnValueOnce(false)
  await click('Export backup')
  expect(await screen.findByText(/Export is unavailable/)).toBeInTheDocument()
  await click('Export backup')
  expect(await screen.findByRole('status')).toHaveTextContent('Backup exported')
  expect(screen.getByLabelText('New passphrase')).toHaveValue('')
})

it('opens, reviews and restores a backup', async () => {
  const onRestored = vi.fn()
  render(<BackupPanel onRestored={onRestored} />)
  const input = screen.getByLabelText('Backup file')
  const large = new File(['x'], 'large.json')
  Object.defineProperty(large, 'size', { value: MAX_BACKUP_BYTES + 1 })
  fireEvent.change(input, { target: { files: [large] } })
  await click('Open backup')
  expect(await screen.findByRole('alert')).toHaveTextContent('too large')

  const file = new File([await encryptBackup(collectBackup(), PASS, '2026-01-01T00:00:00.000Z')], 'b.json')
  fireEvent.change(input, { target: { files: [file] } })
  fill('Backup passphrase', PASS)
  await click('Open backup')
  expect(await screen.findByText(/This backup has/)).toBeInTheDocument()
  expect(onRestored).not.toHaveBeenCalled()
  await click(/Replace my data/)
  expect(await screen.findByText('Backup restored.')).toBeInTheDocument()
  expect(onRestored).toHaveBeenCalledOnce()

  fireEvent.change(input, { target: { files: [] } })
  expect(screen.queryByRole('button', { name: 'Open backup' })).toBeNull()
})
