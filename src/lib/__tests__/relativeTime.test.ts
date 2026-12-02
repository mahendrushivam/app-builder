import { describe, expect, it } from 'vitest'
import { formatRelative } from '../relativeTime'

const now = new Date('2026-06-15T12:00:00Z')
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString()

describe('formatRelative', () => {
  it.each([
    [10, 'now'],
    [5 * 60, '5 minutes ago'],
    [3 * 3600, '3 hours ago'],
    [24 * 3600, 'yesterday'],
    [3 * 24 * 3600, '3 days ago'],
    [14 * 24 * 3600, '2 weeks ago'],
  ])('%i seconds ago → %s', (seconds, text) => {
    expect(formatRelative(ago(seconds), 'en', now)).toBe(text)
  })

  it('localizes to the UI language', () => {
    expect(formatRelative(ago(3 * 24 * 3600), 'es', now)).toBe('hace 3 días')
  })
})
