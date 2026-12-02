import type { ConnectorType, FeedApp, ParameterType } from '../types'

const CONNECTOR_TYPES: ConnectorType[] = [
  'REST API',
  'RSS / Atom',
  'Webhook',
  'CSV / File',
  'Custom',
]

const PARAMETER_TYPES: ParameterType[] = ['string', 'number', 'boolean', 'secret']

function dayKey(isoTimestamp: string): string {
  return isoTimestamp.slice(0, 10)
}

export interface CountDatum {
  label: string
  count: number
}

export function totalApps(apps: FeedApp[]): number {
  return apps.length
}

export function totalParameters(apps: FeedApp[]): number {
  return apps.reduce((sum, app) => sum + app.parameters.length, 0)
}

export function totalActivityEvents(apps: FeedApp[]): number {
  return apps.reduce((sum, app) => sum + app.activityLog.length, 0)
}

export function appsByConnectorType(apps: FeedApp[]): CountDatum[] {
  return CONNECTOR_TYPES.map((type) => ({
    label: type,
    count: apps.filter((a) => a.connectorType === type).length,
  }))
}

export interface CumulativeDatum {
  date: string
  newApps: number
  cumulativeApps: number
}

export function appsCreatedOverTime(apps: FeedApp[]): CumulativeDatum[] {
  if (apps.length === 0) return []
  const counts = new Map<string, number>()
  for (const app of apps) {
    const key = dayKey(app.createdAt)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const days = [...counts.keys()].sort()
  let cumulative = 0
  return days.map((date) => {
    const newApps = counts.get(date) ?? 0
    cumulative += newApps
    return { date, newApps, cumulativeApps: cumulative }
  })
}

export interface ActivityDatum {
  date: string
  events: number
}

export function activityByDay(apps: FeedApp[]): ActivityDatum[] {
  const counts = new Map<string, number>()
  for (const app of apps) {
    for (const entry of app.activityLog) {
      const key = dayKey(entry.timestamp)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, events]) => ({
    date,
    events,
  }))
}

export function parameterTypeDistribution(apps: FeedApp[]): CountDatum[] {
  return PARAMETER_TYPES.map((type) => ({
    label: type,
    count: apps.reduce(
      (sum, app) => sum + app.parameters.filter((p) => p.type === type).length,
      0,
    ),
  }))
}

export interface CompletenessDatum {
  type: ConnectorType
  completeness: number
}

export function connectorCompleteness(apps: FeedApp[]): CompletenessDatum[] {
  return CONNECTOR_TYPES.map((type) => {
    const ofType = apps.filter((a) => a.connectorType === type)
    if (ofType.length === 0) return { type, completeness: 0 }
    const complete = ofType.filter(
      (a) => a.endpoint.trim() !== '' && a.parameters.length > 0,
    ).length
    return { type, completeness: Math.round((complete / ofType.length) * 100) }
  })
}

export interface ScatterDatum {
  name: string
  parameters: number
  activity: number
}

export function parametersVsActivity(apps: FeedApp[]): ScatterDatum[] {
  return apps.map((app) => ({
    name: app.name || 'Untitled App',
    parameters: app.parameters.length,
    activity: app.activityLog.length,
  }))
}

export interface UserActivityDatum {
  user: string
  events: number
}

export function topUsersByActivity(apps: FeedApp[], limit = 5): UserActivityDatum[] {
  const counts = new Map<string, number>()
  for (const app of apps) {
    for (const entry of app.activityLog) {
      counts.set(entry.user, (counts.get(entry.user) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort(([, a], [, b]) => b - a)
    .slice(0, limit)
    .map(([user, events]) => ({ user, events }))
}

export interface TreemapDatum {
  name: string
  connectorType: ConnectorType
  size: number
  [key: string]: unknown
}

export function appsByParameterCount(apps: FeedApp[]): TreemapDatum[] {
  return apps.map((app) => ({
    name: app.name || 'Untitled App',
    connectorType: app.connectorType,
    size: Math.max(app.parameters.length, 1),
  }))
}

export interface FunnelDatum {
  stage: string
  count: number
}

export function configurationFunnel(apps: FeedApp[]): FunnelDatum[] {
  return [
    { stage: 'Created', count: apps.length },
    { stage: 'Has Endpoint', count: apps.filter((a) => a.endpoint.trim() !== '').length },
    { stage: 'Has Parameters', count: apps.filter((a) => a.parameters.length > 0).length },
    {
      stage: 'Has Required Parameter',
      count: apps.filter((a) => a.parameters.some((p) => p.required)).length,
    },
  ]
}
