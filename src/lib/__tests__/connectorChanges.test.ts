import { describe, expect, it } from 'vitest'
import { changedFields, describeChanges } from '../connectorChanges'
import type { ConnectorDraft } from '../connectorChanges'

const base: ConnectorDraft = {
  name: 'Feed',
  description: '',
  connectorType: 'REST API',
  endpoint: 'https://a.io',
  parameters: [{ id: 'p1', key: 'a', value: '1', type: 'string', required: false }],
  scripts: [],
}

describe('changedFields', () => {
  it('is empty when nothing changed', () => {
    expect(changedFields(base, { ...base, parameters: [...base.parameters] })).toEqual([])
  })

  it('lists changed fields in the same order as the DB changed_fields column', () => {
    const draft = { ...base, endpoint: 'https://b.io', name: 'Feed 2', parameters: [] }
    expect(changedFields(base, draft)).toEqual(['name', 'endpoint', 'parameters'])
  })

  it('detects script changes as the "scripts" field', () => {
    const withScript = { ...base, scripts: [{ id: 's1', filename: 'a.py', language: 'python' as const, content: 'x' }] }
    expect(changedFields(base, withScript)).toEqual(['scripts'])
    expect(describeChanges(changedFields(base, { ...withScript, name: 'New' }))).toBe('Updated name and scripts')
  })

  it('treats a parameter reorder or edit as a parameters change', () => {
    const two = { ...base, parameters: [...base.parameters, { ...base.parameters[0], id: 'p2', key: 'b' }] }
    expect(changedFields(two, { ...two, parameters: [...two.parameters].reverse() })).toEqual(['parameters'])
  })
})

describe('describeChanges', () => {
  it.each([
    [['name'], 'Updated name'],
    [['name', 'endpoint'], 'Updated name and endpoint'],
    [['connectorType', 'endpoint', 'parameters'], 'Updated connector type, endpoint and parameters'],
    [[], 'Saved without changes'],
  ] as const)('%j → %s', (fields, text) => {
    expect(describeChanges([...fields])).toBe(text)
  })
})
