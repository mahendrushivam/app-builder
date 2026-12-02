import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, Button, EmptyState, ErrorState, SegmentedControl, Skeleton, StatTile, Table, useToast } from '../ui'
import type { TableColumn } from '../ui'
import { useDownloadMetrics, useRecentDownloads } from '../api/queries'
import { connectorsApi } from '../api/connectors'
import type { DownloadEvent, MetricsRange } from '../api/types'
import { CATEGORICAL, CHART_INK } from '../charts/palette'
import { saveBlob } from '../download'
import { formatRelative } from '../lib/relativeTime'
import { RANGE_OPTIONS, deltaDetail, formatBytes } from '../lib/metricsFormat'

interface DownloadsPanelProps {
  connectorId: string
  onDownload: () => void
}

/** Mock 05: download metrics for one connector. */
export default function DownloadsPanel({ connectorId, onDownload }: DownloadsPanelProps) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const [range, setRange] = useState<MetricsRange>('30d')
  const metrics = useDownloadMetrics(connectorId, range)
  const recent = useRecentDownloads(connectorId)

  if (metrics.isError) {
    return <ErrorState title={t('metrics.loadError')} retryLabel={t('common.retry')} onRetry={() => void metrics.refetch()} />
  }
  const m = metrics.data
  if (!m) return <Skeleton rows={6} label={t('metrics.loading')} />

  if (!m.lastDownload) {
    return (
      <EmptyState
        title={t('metrics.emptyTitle')}
        description={t('metrics.emptyDescription')}
        actions={
          <Button variant="primary" onClick={onDownload}>
            ⬇ {t('download.download')}
          </Button>
        }
      />
    )
  }

  const delta = deltaDetail(t, m.total, m.previousTotal, range)
  const maxByVersion = Math.max(1, ...m.byVersion.map((v) => v.count))
  const dateLabel = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' })

  async function exportCsv() {
    try {
      const file = await connectorsApi.downloadsCsv(connectorId)
      saveBlob(file.filename, file.blob)
    } catch {
      notify(t('apiErrors.network_error'), { tone: 'error' })
    }
  }

  const columns: TableColumn<DownloadEvent>[] = [
    { key: 'user', header: t('metrics.columns.user'), render: (d) => d.user },
    {
      key: 'version',
      header: t('metrics.columns.version'),
      render: (d) => (
        <span className="version-cell">
          <span className="version-chip">v{d.version}</span>
          {d.version === m.currentVersion && <Badge tone="accent">{t('versions.current')}</Badge>}
        </span>
      ),
    },
    { key: 'format', header: t('metrics.columns.format'), render: (d) => (d.format === 'zip' ? 'ZIP' : 'connector.json') },
    { key: 'size', header: t('metrics.columns.size'), align: 'right', render: (d) => formatBytes(d.sizeBytes) },
    {
      key: 'when',
      header: t('metrics.columns.when'),
      align: 'right',
      render: (d) => <span title={new Date(d.at).toLocaleString(i18n.language)}>{formatRelative(d.at, i18n.language)}</span>,
    },
  ]

  return (
    <section className="downloads-panel" aria-labelledby="downloads-title" aria-busy={metrics.isFetching}>
      <div className="section-header section-header-row">
        <h3 id="downloads-title">{t('metrics.title')}</h3>
        <div className="row-actions">
          <SegmentedControl
            label={t('metrics.rangeLabel')}
            value={range}
            onChange={setRange}
            options={RANGE_OPTIONS.map((r) => ({ value: r, label: t(`metrics.ranges.${r}`) }))}
          />
          <Button size="sm" onClick={() => void exportCsv()}>
            ⬇ {t('metrics.exportCsv')}
          </Button>
        </div>
      </div>
      <p className="muted metrics-tz">{t('metrics.timeZoneNote', { tz: m.timeZone })}</p>

      <div className="stat-tiles">
        <StatTile label={t('metrics.tiles.downloads')} value={m.total} detail={delta.text} tone={delta.tone} />
        <StatTile label={t('metrics.tiles.unique')} value={m.uniqueUsers} />
        <StatTile
          label={t('metrics.tiles.last')}
          value={<span className="stat-tile-text">{formatRelative(m.lastDownload.at, i18n.language)}</span>}
          detail={t('metrics.lastDetail', { user: m.lastDownload.user, version: m.lastDownload.version })}
        />
        <StatTile
          label={t('metrics.tiles.latest')}
          value={m.onLatestVersion === null ? '—' : `${Math.round(m.onLatestVersion * 100)}%`}
          detail={t('metrics.latestDetail', { version: m.currentVersion })}
        />
      </div>

      <div className="downloads-grid">
        <section className="card" aria-labelledby="daily-title">
          <div className="card-header">
            <h3 id="daily-title">{t('metrics.daily')}</h3>
          </div>
          <div className="card-body chart-box">
            <ResponsiveContainer width="100%" height={230}>
              <BarChart data={m.daily} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid stroke={CHART_INK.grid} strokeDasharray="3 4" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={dateLabel}
                  stroke={CHART_INK.secondary}
                  tick={{ fill: CHART_INK.secondary, fontSize: 11 }}
                  minTickGap={24}
                />
                <YAxis allowDecimals={false} stroke={CHART_INK.secondary} tick={{ fill: CHART_INK.secondary, fontSize: 11 }} />
                <Tooltip
                  labelFormatter={(d) => dateLabel(String(d))}
                  formatter={(v) => [v as number, t('metrics.tiles.downloads')]}
                  contentStyle={{ background: CHART_INK.surface, border: `1px solid ${CHART_INK.grid}`, borderRadius: 8 }}
                  cursor={{ fill: 'rgba(91,140,255,0.08)' }}
                />
                <Bar dataKey="count" fill={CATEGORICAL[0]} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
            {/* Screen-reader summary of the chart */}
            <p className="visually-hidden">
              {t('metrics.dailySummary', { total: m.total, days: m.daily.length })}
            </p>
          </div>
        </section>

        <section className="card" aria-labelledby="byversion-title">
          <div className="card-header">
            <h3 id="byversion-title">{t('metrics.byVersion')}</h3>
          </div>
          <ul className="card-body bar-list">
            {m.byVersion.length === 0 && <li className="muted">{t('metrics.noneInRange')}</li>}
            {m.byVersion.map((v) => (
              <li key={v.version}>
                <div className="bar-list-label">
                  <span className="version-chip">v{v.version}</span>
                  {v.version === m.currentVersion && <Badge tone="accent">{t('versions.current')}</Badge>}
                  {v.archived && <Badge>{t('versions.archived')}</Badge>}
                  <span className="bar-list-value">{v.count}</span>
                </div>
                <div className="bar-track" aria-hidden="true">
                  <div
                    className={`bar-fill ${v.version === m.currentVersion ? 'bar-fill-current' : ''}`}
                    style={{ width: `${(v.count / maxByVersion) * 100}%` }}
                  />
                </div>
              </li>
            ))}
            <li className="muted bar-list-footnote">
              {t('metrics.formats', { zip: m.byFormat.zip, json: m.byFormat.json })}
            </li>
          </ul>
        </section>
      </div>

      <section className="card" aria-labelledby="recent-downloads-title">
        <div className="card-header">
          <h3 id="recent-downloads-title">{t('metrics.recent')}</h3>
        </div>
        <Table
          columns={columns}
          rows={recent.data?.items ?? []}
          rowKey={(d) => String(d.id)}
          emptyMessage={t('metrics.noneYet')}
          mobileCards
        />
      </section>
    </section>
  )
}
