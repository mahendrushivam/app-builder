import type { TFunction } from 'i18next'
import type { MetricsRange } from '../api/types'

// Formatting shared by the download dialog, the Downloads tab, the list and
// Analytics (kept out of the chart components so importing it doesn't pull
// recharts into the main bundle).

export const RANGE_OPTIONS: MetricsRange[] = ['7d', '30d', '90d', 'all']

export function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`
}

/** "▲ 18% vs previous 30 days" (or an absolute change when the previous period was 0). */
export function deltaDetail(
  t: TFunction,
  total: number,
  previous: number | null,
  range: MetricsRange,
): { text?: string; tone: 'default' | 'up' | 'down' } {
  if (previous === null) return { tone: 'default' }
  const period = t(`metrics.previousPeriod.${range}`)
  if (previous === 0) {
    return total === 0
      ? { text: t('metrics.noChange', { period }), tone: 'default' }
      : { text: t('metrics.newSince', { count: total, period }), tone: 'up' }
  }
  const pct = Math.round(((total - previous) / previous) * 100)
  if (pct === 0) return { text: t('metrics.noChange', { period }), tone: 'default' }
  return {
    text: t(pct > 0 ? 'metrics.up' : 'metrics.down', { pct: Math.abs(pct), period, previous }),
    tone: pct > 0 ? 'up' : 'down',
  }
}

