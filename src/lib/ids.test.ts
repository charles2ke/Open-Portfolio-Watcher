import { describe, expect, it, vi } from 'vitest'
import { newId } from './ids'

describe('newId', () => {
  it('uses crypto.randomUUID when available', () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'uuid-1' })
    expect(newId()).toBe('uuid-1')
    vi.unstubAllGlobals()
  })

  it('falls back to secure random bytes when randomUUID is missing', () => {
    vi.stubGlobal('crypto', { getRandomValues: (bytes: Uint8Array) => bytes.fill(10) })
    expect(newId()).toBe(`w-${'0a'.repeat(16)}`)
    vi.unstubAllGlobals()
  })
})
