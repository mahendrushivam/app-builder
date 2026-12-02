import type { FeedApp } from './types'

// Before Milestone 3, connectors lived only in this browser's localStorage.
// They're now in the database; this module only reads that legacy data for
// the one-time import (see MigrationBanner) and then sets it aside.

export const LEGACY_APPS_KEY = 'app-builder:apps'
export const MIGRATED_APPS_KEY = 'app-builder:apps:migrated'
const DISMISSED_UNTIL_KEY = 'app-builder:migration-dismissed-until'

export function loadLegacyApps(): FeedApp[] {
  try {
    const raw = localStorage.getItem(LEGACY_APPS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Renamed, not deleted, so the original data can still be recovered. */
export function markLegacyAppsMigrated(): void {
  const raw = localStorage.getItem(LEGACY_APPS_KEY)
  if (raw !== null) localStorage.setItem(MIGRATED_APPS_KEY, raw)
  localStorage.removeItem(LEGACY_APPS_KEY)
}

export function dismissMigrationFor(days: number, now = Date.now()): void {
  localStorage.setItem(DISMISSED_UNTIL_KEY, String(now + days * 24 * 3600 * 1000))
}

export function isMigrationDismissed(now = Date.now()): boolean {
  return Number(localStorage.getItem(DISMISSED_UNTIL_KEY) ?? 0) > now
}

export function makeId(): string {
  return crypto.randomUUID()
}
