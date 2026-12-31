/** Small, dependency-free wrapper around localStorage that never throws. */
export function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = globalThis.localStorage.getItem(key)
    if (raw === null) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** Returns whether the value was stored; storage can be full or blocked. */
export function writeJSON(key: string, value: unknown): boolean {
  try {
    globalThis.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export function remove(key: string): void {
  try {
    globalThis.localStorage.removeItem(key)
  } catch {
    /* ignore */
  }
}

export const STORAGE_KEYS = {
  user: 'pw.user',
  watches: 'pw.watches',
  alertState: 'pw.alertState',
  lastQuotes: 'pw.lastQuotes',
  theme: 'pw.theme',
} as const
