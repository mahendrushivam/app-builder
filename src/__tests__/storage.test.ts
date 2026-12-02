import { beforeEach, describe, expect, it } from 'vitest'
import {
  LEGACY_APPS_KEY,
  MIGRATED_APPS_KEY,
  dismissMigrationFor,
  isMigrationDismissed,
  loadLegacyApps,
  makeId,
  markLegacyAppsMigrated,
} from '../storage'

describe('legacy browser storage (one-time migration)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('returns an empty array when nothing is stored', () => {
    expect(loadLegacyApps()).toEqual([])
  })

  it('reads connectors saved before Milestone 3', () => {
    localStorage.setItem(LEGACY_APPS_KEY, JSON.stringify([{ id: '1', name: 'Old' }]))
    expect(loadLegacyApps()).toEqual([{ id: '1', name: 'Old' }])
  })

  it('treats corrupt or non-array data as empty', () => {
    localStorage.setItem(LEGACY_APPS_KEY, '{not valid json')
    expect(loadLegacyApps()).toEqual([])
    localStorage.setItem(LEGACY_APPS_KEY, JSON.stringify({ not: 'an array' }))
    expect(loadLegacyApps()).toEqual([])
  })

  it('sets migrated data aside instead of deleting it', () => {
    localStorage.setItem(LEGACY_APPS_KEY, JSON.stringify([{ id: '1' }]))
    markLegacyAppsMigrated()
    expect(localStorage.getItem(LEGACY_APPS_KEY)).toBeNull()
    expect(localStorage.getItem(MIGRATED_APPS_KEY)).toBe(JSON.stringify([{ id: '1' }]))
    expect(loadLegacyApps()).toEqual([])
  })

  it('remembers "Not now" for the given number of days', () => {
    const now = Date.UTC(2026, 0, 1)
    dismissMigrationFor(7, now)
    expect(isMigrationDismissed(now + 6 * 24 * 3600 * 1000)).toBe(true)
    expect(isMigrationDismissed(now + 8 * 24 * 3600 * 1000)).toBe(false)
  })

  it('makeId produces unique ids', () => {
    expect(makeId()).not.toBe(makeId())
  })
})
