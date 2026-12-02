import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Funnel,
  FunnelChart,
  Legend,
  Line,
  LineChart,
  LabelList,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  Treemap,
  XAxis,
  YAxis,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { useAnalyticsDataset } from '../api/queries'
import { toFeedApp } from '../api/mappers'
import ChartCard from '../charts/ChartCard.tsx'
import { useSearchParams } from 'react-router-dom'
import { Button, ErrorState, Skeleton, TabPanel, Tabs, useToast } from '../ui'
import WorkspaceDownloads from '../components/WorkspaceDownloads.tsx'
import type { FeedApp } from '../types'
import { downloadJSON } from '../download'
import { CATEGORICAL, CHART_INK, SEQUENTIAL_BLUE } from '../charts/palette'
import {
  activityByDay,
  appsByConnectorType,
  appsByParameterCount,
  appsCreatedOverTime,
  configurationFunnel,
  connectorCompleteness,
  parameterTypeDistribution,
  parametersVsActivity,
  topUsersByActivity,
  totalActivityEvents,
  totalApps,
  totalParameters,
} from '../lib/analytics'

const axisProps = {
  stroke: CHART_INK.secondary,
  tick: { fill: CHART_INK.secondary, fontSize: 12 },
}

const tooltipStyle = {
  background: CHART_INK.surface,
  border: `1px solid ${CHART_INK.grid}`,
  borderRadius: 8,
  color: CHART_INK.primary,
  fontSize: 13,
}

const ANALYTICS_TABS = ['configuration', 'downloads'] as const
type AnalyticsTab = (typeof ANALYTICS_TABS)[number]

export default function AnalyticsPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const tab: AnalyticsTab = params.get('tab') === 'downloads' ? 'downloads' : 'configuration'

  return (
    <div className="analytics">
      <h2>{t('analytics.title')}</h2>
      <p className="muted">{t('analytics.subtitle')}</p>
      <Tabs
        idPrefix="analytics"
        label={t('analytics.tabsLabel')}
        activeId={tab}
        onChange={(id) => setParams(id === 'configuration' ? {} : { tab: id }, { replace: true })}
        tabs={ANALYTICS_TABS.map((id) => ({ id, label: t(`analytics.tabs.${id}`) }))}
      />
      <TabPanel idPrefix="analytics" id={tab}>
        {tab === 'configuration' ? <ConfigurationAnalytics /> : <WorkspaceDownloads />}
      </TabPanel>
    </div>
  )
}

function ConfigurationAnalytics() {
  const { t } = useTranslation()
  const dataset = useAnalyticsDataset()

  if (dataset.isPending) return <Skeleton rows={5} label={t('common.loadingAnalytics')} />
  if (dataset.isError) {
    return (
      <ErrorState
        title={t('analytics.loadError')}
        retryLabel={t('common.retry')}
        onRetry={() => void dataset.refetch()}
      />
    )
  }
  return <AnalyticsView apps={dataset.data.connectors.map(toFeedApp)} />
}

/** The charts are pure functions of the workspace's connectors (lib/analytics.ts). */
function AnalyticsView({ apps }: { apps: FeedApp[] }) {
  const { t } = useTranslation()
  const { notify } = useToast()

  const byConnectorType = appsByConnectorType(apps)
  const createdOverTime = appsCreatedOverTime(apps)
  const activityDaily = activityByDay(apps)
  const paramTypes = parameterTypeDistribution(apps)
  const completeness = connectorCompleteness(apps)
  const scatterData = parametersVsActivity(apps)
  const topUsers = topUsersByActivity(apps).map((u, i) => ({
    ...u,
    fill: CATEGORICAL[i % CATEGORICAL.length],
  }))
  const treemapData = appsByParameterCount(apps)
  const funnelData = configurationFunnel(apps).map((d, i) => ({
    ...d,
    fill: SEQUENTIAL_BLUE[Math.min(i, SEQUENTIAL_BLUE.length - 1)],
  }))

  const hasApps = apps.length > 0

  function handleExportReport() {
    downloadJSON('app-builder-analytics-report.json', {
      generatedFrom: `${apps.length} app(s)`,
      totals: {
        totalApps: totalApps(apps),
        totalParameters: totalParameters(apps),
        totalActivityEvents: totalActivityEvents(apps),
      },
      appsByConnectorType: byConnectorType,
      appsCreatedOverTime: createdOverTime,
      activityByDay: activityDaily,
      parameterTypeDistribution: paramTypes,
      connectorCompleteness: completeness,
      parametersVsActivity: scatterData,
      topUsersByActivity: topUsers.map(({ user, events }) => ({ user, events })),
      appsByParameterCount: treemapData,
      configurationFunnel: funnelData.map(({ stage, count }) => ({ stage, count })),
    })
    notify(t('analytics.exportedToast'))
  }

  return (
    <div>
      <div className="export-row">
        <Button variant="secondary" onClick={handleExportReport}>
          {t('analytics.exportReport')}
        </Button>
      </div>

      <div className="stat-tiles">
        <div className="stat-tile">
          <span className="stat-tile-value">{totalApps(apps)}</span>
          <span className="stat-tile-label">{t('analytics.stats.appsCreated')}</span>
        </div>
        <div className="stat-tile">
          <span className="stat-tile-value">{totalParameters(apps)}</span>
          <span className="stat-tile-label">{t('analytics.stats.parametersConfigured')}</span>
        </div>
        <div className="stat-tile">
          <span className="stat-tile-value">{totalActivityEvents(apps)}</span>
          <span className="stat-tile-label">{t('analytics.stats.activityEvents')}</span>
        </div>
      </div>

      {!hasApps ? (
        <p className="muted">{t('analytics.emptyState')}</p>
      ) : (
        <div className="chart-grid">
          <ChartCard
            title={t('analytics.charts.byConnectorType.title')}
            description={t('analytics.charts.byConnectorType.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={byConnectorType}>
                <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
                <XAxis dataKey="label" {...axisProps} />
                <YAxis allowDecimals={false} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar
                  dataKey="count"
                  name={t('analytics.series.apps')}
                  fill={CATEGORICAL[0]}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.cumulativeApps.title')}
            description={t('analytics.charts.cumulativeApps.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={createdOverTime}>
                <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} />
                <YAxis allowDecimals={false} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  type="monotone"
                  dataKey="cumulativeApps"
                  name={t('analytics.series.totalApps')}
                  stroke={CATEGORICAL[0]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.dailyActivity.title')}
            description={t('analytics.charts.dailyActivity.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={activityDaily}>
                <defs>
                  <linearGradient id="activityFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CATEGORICAL[1]} stopOpacity={0.45} />
                    <stop offset="100%" stopColor={CATEGORICAL[1]} stopOpacity={0.05} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} />
                <YAxis allowDecimals={false} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} />
                <Area
                  type="monotone"
                  dataKey="events"
                  name={t('analytics.series.events')}
                  stroke={CATEGORICAL[1]}
                  strokeWidth={2}
                  fill="url(#activityFill)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.parameterTypes.title')}
            description={t('analytics.charts.parameterTypes.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Tooltip contentStyle={tooltipStyle} />
                <Pie
                  data={paramTypes}
                  dataKey="count"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  outerRadius={90}
                  label={pieSliceLabel}
                >
                  {paramTypes.map((entry, i) => (
                    <Cell key={entry.label} fill={CATEGORICAL[i % CATEGORICAL.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.completeness.title')}
            description={t('analytics.charts.completeness.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <RadarChart data={completeness}>
                <PolarGrid stroke={CHART_INK.grid} />
                <PolarAngleAxis dataKey="type" tick={{ fill: CHART_INK.secondary, fontSize: 11 }} />
                <PolarRadiusAxis
                  angle={30}
                  domain={[0, 100]}
                  tick={{ fill: CHART_INK.secondary, fontSize: 10 }}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Radar
                  name={t('analytics.series.completenessPercent')}
                  dataKey="completeness"
                  stroke={CATEGORICAL[0]}
                  fill={CATEGORICAL[0]}
                  fillOpacity={0.35}
                />
              </RadarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.scatter.title')}
            description={t('analytics.charts.scatter.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <ScatterChart>
                <CartesianGrid stroke={CHART_INK.grid} />
                <XAxis
                  type="number"
                  dataKey="parameters"
                  name={t('dashboard.columns.parameters')}
                  allowDecimals={false}
                  {...axisProps}
                />
                <YAxis
                  type="number"
                  dataKey="activity"
                  name={t('analytics.stats.activityEvents')}
                  allowDecimals={false}
                  {...axisProps}
                />
                <Tooltip contentStyle={tooltipStyle} cursor={{ strokeDasharray: '3 3' }} />
                <Scatter name={t('analytics.series.apps')} data={scatterData} fill={CATEGORICAL[0]} />
              </ScatterChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.topUsers.title')}
            description={t('analytics.charts.topUsers.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <RadialBarChart
                data={topUsers}
                innerRadius="20%"
                outerRadius="90%"
                startAngle={90}
                endAngle={-270}
              >
                <Tooltip contentStyle={tooltipStyle} />
                <RadialBar dataKey="events" name={t('analytics.series.events')} background>
                  <LabelList dataKey="user" position="insideStart" fill={CHART_INK.primary} />
                </RadialBar>
                <Legend
                  iconType="circle"
                  wrapperStyle={{ color: CHART_INK.secondary, fontSize: 12 }}
                />
              </RadialBarChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.composed.title')}
            description={t('analytics.charts.composed.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={createdOverTime}>
                <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
                <XAxis dataKey="date" {...axisProps} />
                <YAxis allowDecimals={false} {...axisProps} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ color: CHART_INK.secondary, fontSize: 12 }} />
                <Bar
                  dataKey="newApps"
                  name={t('analytics.series.newApps')}
                  fill={CATEGORICAL[0]}
                  radius={[4, 4, 0, 0]}
                />
                <Line
                  type="monotone"
                  dataKey="cumulativeApps"
                  name={t('analytics.series.cumulative')}
                  stroke={CATEGORICAL[1]}
                  strokeWidth={2}
                  dot={{ r: 3 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.treemap.title')}
            description={t('analytics.charts.treemap.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <Treemap
                data={treemapData}
                dataKey="size"
                nameKey="name"
                stroke={CHART_INK.surface}
                fill={CATEGORICAL[0]}
                content={<TreemapCell />}
              />
            </ResponsiveContainer>
          </ChartCard>

          <ChartCard
            title={t('analytics.charts.funnel.title')}
            description={t('analytics.charts.funnel.description')}
          >
            <ResponsiveContainer width="100%" height={260}>
              <FunnelChart>
                <Tooltip contentStyle={tooltipStyle} />
                <Funnel dataKey="count" data={funnelData} nameKey="stage" isAnimationActive>
                  <LabelList
                    dataKey="stage"
                    position="right"
                    fill={CHART_INK.primary}
                    stroke="none"
                  />
                  {funnelData.map((entry) => (
                    <Cell key={entry.stage} fill={entry.fill} />
                  ))}
                </Funnel>
              </FunnelChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      )}
    </div>
  )
}

// Recharts types this callback's props as a large geometry union that doesn't
// know about our `label`/`count` data fields, so we read them loosely here.
function pieSliceLabel(props: any): string {
  return `${props.label}: ${props.count}`
}

const CONNECTOR_COLOR_ORDER = [
  'REST API',
  'RSS / Atom',
  'Webhook',
  'CSV / File',
  'Custom',
]

function TreemapCell(props: unknown) {
  const { x, y, width, height, name, connectorType } = props as {
    x: number
    y: number
    width: number
    height: number
    name: string
    connectorType: string
  }
  const colorIndex = CONNECTOR_COLOR_ORDER.indexOf(connectorType)
  const fill = CATEGORICAL[colorIndex === -1 ? 0 : colorIndex % CATEGORICAL.length]
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        style={{ fill, stroke: CHART_INK.surface, strokeWidth: 2 }}
      />
      {width > 60 && height > 24 && (
        <text
          x={x + 6}
          y={y + 16}
          fontSize={11}
          fill={CHART_INK.primary}
          style={{ pointerEvents: 'none' }}
        >
          {name}
        </text>
      )}
    </g>
  )
}
