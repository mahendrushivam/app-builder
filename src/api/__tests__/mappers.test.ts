import { describe, expect, it } from 'vitest'
import { toConfigInput, toDraft, toFeedApp, toLegacyInput } from '../mappers'
import type { ConnectorDetail } from '../types'

const detail: ConnectorDetail = {
  id: 'c1',
  name: 'Weather',
  description: '',
  connectorType: 'rss_atom',
  endpoint: 'https://a.io',
  status: 'ready',
  readiness: { hasValidEndpoint: true, missingRequiredCount: 0, blankKeyCount: 0, duplicateKeyCount: 0 },
  parameterCount: 3,
  scriptCount: 1,
  downloads30d: 0,
  currentVersion: 4,
  createdBy: { id: 1, username: 'alice' },
  updatedBy: { id: 2, username: 'bob' },
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-02T00:00:00Z',
  parameters: [
    { id: 'p1', key: 'feed_url', type: 'string', required: true, value: 'https://a.io', hasValue: true },
    { id: 'p2', key: 'token', type: 'secret', required: true, value: null, hasValue: true },
    { id: 'p3', key: 'unset', type: 'secret', required: false, value: null, hasValue: false },
  ],
  scripts: [{ id: 's1', filename: 'fetch.py', language: 'python', content: 'print(1)\n' }],
}

describe('toDraft / toConfigInput', () => {
  it('maps slugs to labels and secrets to "" + hasValue', () => {
    const draft = toDraft(detail)
    expect(draft.connectorType).toBe('RSS / Atom')
    expect(draft.parameters[1]).toEqual({ id: 'p2', key: 'token', type: 'secret', required: true, value: '', hasValue: true })
  })

  it('keeps untouched secrets (value omitted), sends typed ones, and null when never set', () => {
    const draft = toDraft(detail)
    expect(toConfigInput(draft).parameters).toEqual([
      { id: 'p1', key: 'feed_url', type: 'string', required: true, value: 'https://a.io' },
      { id: 'p2', key: 'token', type: 'secret', required: true },
      { id: 'p3', key: 'unset', type: 'secret', required: false, value: null },
    ])
    draft.parameters[1] = { ...draft.parameters[1], value: 'new-secret' }
    expect(toConfigInput(draft).parameters[1]).toMatchObject({ value: 'new-secret' })
    expect(toConfigInput(draft).connectorType).toBe('rss_atom')
  })

  it('carries scripts through draft and save body (filename trimmed)', () => {
    const draft = toDraft(detail)
    expect(draft.scripts).toEqual(detail.scripts)
    draft.scripts = [{ ...draft.scripts[0], filename: ' fetch.py ' }]
    expect(toConfigInput(draft).scripts).toEqual([{ id: 's1', filename: 'fetch.py', language: 'python', content: 'print(1)\n' }])
  })

  it('round-trips without spurious changes', () => {
    expect(toDraft(detail)).toEqual(toDraft(structuredClone(detail)))
  })
})

describe('toFeedApp / toLegacyInput', () => {
  it('produces the analytics/export shape with no secret values', () => {
    const app = toFeedApp({ ...detail, activity: [{ user: 'bob', action: 'Updated name', at: '2026-01-02T00:00:00Z' }] })
    expect(app.connectorType).toBe('RSS / Atom')
    expect(app.parameters[1].value).toBe('')
    expect(app.activityLog).toEqual([{ id: 'c1-0', user: 'bob', action: 'Updated name', timestamp: '2026-01-02T00:00:00Z' }])
  })

  it('turns a legacy/exported app into an import item keyed by its id', () => {
    expect(toLegacyInput({ id: 'legacy-1', name: 'Old', connectorType: 'Webhook' })).toEqual({
      id: 'legacy-1',
      name: 'Old',
      description: undefined,
      connectorType: 'Webhook',
      endpoint: undefined,
      parameters: [],
    })
  })
})
