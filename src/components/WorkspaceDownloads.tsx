import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge, EmptyState, ErrorState, SegmentedControl, Skeleton, StatTile, Table } from '../ui'
import type { TableColumn } from '../ui'
import { useWorkspaceMetrics } from '../api/queries'
import { toLabel } from '../api/connectorTypes'
import type { MetricsRange, WorkspaceDownloadMetrics } from '../api/types'
import { CATEGORICAL, CHART_INK } from '../charts/palette'
import { RANGE_OPTIONS, deltaDetail } from '../lib/metricsFormat'

type TopConnector = WorkspaceDownloadMetrics['topConnectors'][number]

/** Mock 06: workspace-wide download metrics (Analytics → Downloads). */
export default function WorkspaceDownloads() {
  const { t, i18n } = useTranslation()
  const [range, setRange] = useState<MetricsRange>('30d')
  const metrics = useWorkspaceMetrics(range)

  if (metrics.isError) {
    return <ErrorState title={t('metrics.loadError')} retryLabel={t('common.retry')} onRetry={() => void metrics.refetch()} />
  }
  const m = metrics.data
  if (!m) return <Skeleton rows={6} label={t('metrics.loading')} />

  const delta = deltaDetail(t, m.total, m.previousTotal, range)
  const maxTop = Math.max(1, ...m.topConnectors.map((c) => c.downloads))
  const dateLabel = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' })
  const series = m.daily.map((d, i) => ({ date: d.date, current: d.count, previous: m.previousDaily?.[i]?.count }))

  const columns: TableColumn<TopConnector>[] = [
    { key: 'rank', header: '#', width: '40px', render: (c) => m.topConnectors.indexOf(c) + 1 },
    {
      key: 'name',
      header: t('metrics.columns.connector'),
      render: (c) => (
        <Link className="table-link" to={`/connectors/${c.id}?tab=downloads`}>
          {c.name}
        </Link>
      ),
    },
    { key: 'type', header: t('dashboard.columns.type'), render: (c) => <Badge>{toLabel(c.connectorType)}</Badge> },
    {
      key: 'downloads',
      header: t('metrics.tiles.downloads'),
      render: (c) => (
        <div className="inline-bar">
          <div className="bar-track" aria-hidden="true">
            <div className="bar-fill" style={{ width: `${(c.downloads / maxTop) * 100}%` }} />
          </div>
          <span className="bar-list-value">{c.downloads}</span>
        </div>
      ),
    },
    { key: 'unique', header: t('metrics.tiles.unique'), align: 'right', render: (c) => c.uniqueUsers },
  ]

  return (
    <section aria-labelledby="workspace-downloads-title" aria-busy={metrics.isFetching}>
      <div className="section-header section-header-row">
        <h3 id="workspace-downloads-title">{t('metrics.workspaceTitle')}</h3>
        <SegmentedControl
          label={t('metrics.rangeLabel')}
          value={range}
          onChange={setRange}
          options={RANGE_OPTIONS.map((r) => ({ value: r, label: t(`metrics.ranges.${r}`) }))}
        />
      </div>
      <p className="muted metrics-tz">{t('metrics.timeZoneNote', { tz: m.timeZone })}</p>

      <div className="stat-tiles">
        <StatTile label={t('metrics.tiles.total')} value={m.total} detail={delta.text} tone={delta.tone} />
        <StatTile label={t('metrics.tiles.unique')} value={m.uniqueUsers} />
        <StatTile
          label={t('metrics.tiles.connectorsDownloaded')}
          value={`${m.connectorsDownloaded} / ${m.liveConnectors}`}
          detail={t('metrics.neverCount', { count: m.neverDownloaded.total })}
        />
        <StatTile label={t('metrics.tiles.median')} value={Number.isInteger(m.medianPerConnector) ? m.medianPerConnector : m.medianPerConnector.toFixed(1)} />
      </div>

      {m.total === 0 && m.neverDownloaded.total === m.liveConnectors ? (
        <EmptyState title={t('metrics.workspaceEmptyTitle')} description={t('metrics.workspaceEmptyDescription')} />
      ) : (
        <>
          <section className="card chart-section" aria-labelledby="over-time-title">
            <div className="card-header">
              <h3 id="over-time-title">{t('metrics.overTime')}</h3>
            </div>
            <div className="card-body chart-box">
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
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
                    contentStyle={{ background: CHART_INK.surface, border: `1px solid ${CHART_INK.grid}`, borderRadius: 8 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Area
                    type="monotone"
                    dataKey="current"
                    name={t('metrics.thisPeriod')}
                    stroke={CATEGORICAL[0]}
                    fill={CATEGORICAL[0]}
                    fillOpacity={0.18}
                    strokeWidth={2}
                  />
                  {m.previousDaily && (
                    <Line
                      type="monotone"
                      dataKey="previous"
                      name={t('metrics.previousPeriodLabel')}
                      stroke={CHART_INK.secondary}
                      strokeDasharray="5 4"
                      dot={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
              <p className="visually-hidden">{t('metrics.dailySummary', { total: m.total, days: m.daily.length })}</p>
            </div>
          </section>

          <div className="downloads-grid">
            <section className="card" aria-labelledby="top-connectors-title">
              <div className="card-header">
                <h3 id="top-connectors-title">{t('metrics.topConnectors')}</h3>
              </div>
              <Table
                columns={columns}
                rows={m.topConnectors}
                rowKey={(c) => c.id}
                emptyMessage={t('metrics.noneInRange')}
                mobileCards
              />
            </section>
            <section className="card" aria-labelledby="never-title">
              <div className="card-header">
                <h3 id="never-title">
                  {t('metrics.neverTitle')} <span className="count-pill">{m.neverDownloaded.total}</span>
                </h3>
              </div>
              <ul className="card-body never-list">
                {m.neverDownloaded.items.length === 0 && <li className="muted">{t('metrics.neverNone')}</li>}
                {m.neverDownloaded.items.map((c) => (
                  <li key={c.id}>
                    <Link className="table-link" to={`/connectors/${c.id}`}>
                      {c.name}
                    </Link>
                    <Badge dot tone={c.status === 'ready' ? 'success' : 'warning'}>
                      {t(`status.${c.status}`)}
                    </Badge>
                  </li>
                ))}
                {m.neverDownloaded.total > m.neverDownloaded.items.length && (
                  <li className="muted">{t('metrics.neverMore', { count: m.neverDownloaded.total - m.neverDownloaded.items.length })}</li>
                )}
                <li className="muted never-hint">{t('metrics.neverHint')}</li>
              </ul>
            </section>
          </div>
        </>
      )}
    </section>
  )
}
