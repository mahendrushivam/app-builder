import { describe, expect, it } from 'vitest'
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
} from '../analytics'
import type { FeedApp } from '../../types'

function app(overrides: Partial<FeedApp>): FeedApp {
  return {
    id: overrides.id ?? 'id',
    name: 'App',
    description: '',
    connectorType: 'REST API',
    endpoint: '',
    parameters: [],
    activityLog: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const fixture: FeedApp[] = [
  app({
    id: '1',
    name: 'Weather Feed',
    connectorType: 'REST API',
    endpoint: 'https://example.com/weather',
    createdAt: '2026-01-01T00:00:00.000Z',
    parameters: [
      { id: 'p1', key: 'api_key', value: 'x', type: 'secret', required: true },
      { id: 'p2', key: 'units', value: 'metric', type: 'string', required: false },
    ],
    activityLog: [
      { id: 'a1', user: 'alice', action: 'Created app', timestamp: '2026-01-01T00:00:00.000Z' },
      { id: 'a2', user: 'bob', action: 'Updated name', timestamp: '2026-01-02T00:00:00.000Z' },
    ],
  }),
  app({
    id: '2',
    name: 'News RSS',
    connectorType: 'RSS / Atom',
    endpoint: '',
    createdAt: '2026-01-02T00:00:00.000Z',
    parameters: [],
    activityLog: [
      { id: 'a3', user: 'alice', action: 'Created app', timestamp: '2026-01-02T00:00:00.000Z' },
    ],
  }),
]

describe('totals', () => {
  it('counts apps, parameters, and activity events', () => {
    expect(totalApps(fixture)).toBe(2)
    expect(totalParameters(fixture)).toBe(2)
    expect(totalActivityEvents(fixture)).toBe(3)
  })
})

describe('appsByConnectorType', () => {
  it('zero-fills every known connector type', () => {
    const result = appsByConnectorType(fixture)
    expect(result).toEqual([
      { label: 'REST API', count: 1 },
      { label: 'RSS / Atom', count: 1 },
      { label: 'Webhook', count: 0 },
      { label: 'CSV / File', count: 0 },
      { label: 'Custom', count: 0 },
    ])
  })
})

describe('appsCreatedOverTime', () => {
  it('returns an empty array with no apps', () => {
    expect(appsCreatedOverTime([])).toEqual([])
  })

  it('buckets by day and accumulates a running total', () => {
    expect(appsCreatedOverTime(fixture)).toEqual([
      { date: '2026-01-01', newApps: 1, cumulativeApps: 1 },
      { date: '2026-01-02', newApps: 1, cumulativeApps: 2 },
    ])
  })
})

describe('activityByDay', () => {
  it('counts activity log entries per day across all apps', () => {
    expect(activityByDay(fixture)).toEqual([
      { date: '2026-01-01', events: 1 },
      { date: '2026-01-02', events: 2 },
    ])
  })
})

describe('parameterTypeDistribution', () => {
  it('zero-fills every known parameter type', () => {
    expect(parameterTypeDistribution(fixture)).toEqual([
      { label: 'string', count: 1 },
      { label: 'number', count: 0 },
      { label: 'boolean', count: 0 },
      { label: 'secret', count: 1 },
    ])
  })
})

describe('connectorCompleteness', () => {
  it('is 100% only when endpoint and parameters are both present', () => {
    const result = connectorCompleteness(fixture)
    expect(result.find((r) => r.type === 'REST API')).toEqual({
      type: 'REST API',
      completeness: 100,
    })
    expect(result.find((r) => r.type === 'RSS / Atom')).toEqual({
      type: 'RSS / Atom',
      completeness: 0,
    })
  })

  it('reports 0% for connector types with no apps', () => {
    const result = connectorCompleteness(fixture)
    expect(result.find((r) => r.type === 'Webhook')?.completeness).toBe(0)
  })
})

describe('parametersVsActivity', () => {
  it('pairs each app with its parameter and activity counts', () => {
    expect(parametersVsActivity(fixture)).toEqual([
      { name: 'Weather Feed', parameters: 2, activity: 2 },
      { name: 'News RSS', parameters: 0, activity: 1 },
    ])
  })
})

describe('topUsersByActivity', () => {
  it('ranks users by total activity events across apps', () => {
    expect(topUsersByActivity(fixture)).toEqual([
      { user: 'alice', events: 2 },
      { user: 'bob', events: 1 },
    ])
  })

  it('respects the limit argument', () => {
    expect(topUsersByActivity(fixture, 1)).toEqual([{ user: 'alice', events: 2 }])
  })
})

describe('appsByParameterCount', () => {
  it('floors cell size at 1 even with zero parameters', () => {
    const result = appsByParameterCount(fixture)
    expect(result).toEqual([
      { name: 'Weather Feed', connectorType: 'REST API', size: 2 },
      { name: 'News RSS', connectorType: 'RSS / Atom', size: 1 },
    ])
  })
})

describe('configurationFunnel', () => {
  it('narrows from created to has-required-parameter', () => {
    expect(configurationFunnel(fixture)).toEqual([
      { stage: 'Created', count: 2 },
      { stage: 'Has Endpoint', count: 1 },
      { stage: 'Has Parameters', count: 1 },
      { stage: 'Has Required Parameter', count: 1 },
    ])
  })
})
