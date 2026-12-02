import { describe, expect, it } from 'vitest'
import i18n from '../../i18n'
import { deltaDetail, formatBytes } from '../metricsFormat'

const t = i18n.t.bind(i18n)

describe('deltaDetail', () => {
  it('shows the percentage change against the previous period', () => {
    expect(deltaDetail(t, 118, 100, '30d')).toEqual({ text: '▲ 18% vs previous 30 days (100)', tone: 'up' })
    expect(deltaDetail(t, 50, 100, '7d')).toEqual({ text: '▼ 50% vs previous 7 days (100)', tone: 'down' })
  })

  it('handles no change, a zero previous period, and "all time" (no comparison)', () => {
    expect(deltaDetail(t, 10, 10, '30d').text).toBe('No change vs previous 30 days')
    expect(deltaDetail(t, 0, 0, '30d').text).toBe('No change vs previous 30 days')
    expect(deltaDetail(t, 4, 0, '30d')).toEqual({ text: '▲ 4 more than the previous 30 days', tone: 'up' })
    expect(deltaDetail(t, 4, null, 'all')).toEqual({ tone: 'default' })
  })
})

describe('formatBytes', () => {
  it('uses B below 1 KB and one decimal KB above', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(5632)).toBe('5.5 KB')
  })
})
