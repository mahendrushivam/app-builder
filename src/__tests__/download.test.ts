import { describe, expect, it } from 'vitest'
import { redactSecrets, slugify, toCSV } from '../download'
import type { FeedApp } from '../types'

describe('slugify', () => {
  it('lowercases and hyphenates text', () => {
    expect(slugify('My Feed Connector')).toBe('my-feed-connector')
  })

  it('strips non-alphanumeric characters', () => {
    expect(slugify('Weather API!! (v2)')).toBe('weather-api-v2')
  })

  it('falls back to "app" for empty input', () => {
    expect(slugify('')).toBe('app')
    expect(slugify('   ')).toBe('app')
  })
})

describe('toCSV', () => {
  it('returns an empty string for no rows', () => {
    expect(toCSV([])).toBe('')
  })

  it('builds a header row from the first object\'s keys', () => {
    const csv = toCSV([{ name: 'A', count: 1 }])
    expect(csv).toBe('name,count\nA,1')
  })

  it('quotes cells containing commas, quotes, or newlines', () => {
    const csv = toCSV([{ name: 'Foo, Inc.', note: 'He said "hi"' }])
    expect(csv).toBe('name,note\n"Foo, Inc.","He said ""hi"""')
  })

  it('renders null/undefined as an empty cell', () => {
    const csv = toCSV([{ a: null, b: undefined }])
    expect(csv).toBe('a,b\n,')
  })
})

describe('redactSecrets', () => {
  const app: FeedApp = {
    id: '1',
    name: 'Feed',
    description: '',
    connectorType: 'REST API',
    endpoint: 'https://a.io',
    parameters: [
      { id: 'p1', key: 'api_key', value: 'sk_live_123', type: 'secret', required: true },
      { id: 'p2', key: 'region', value: 'eu', type: 'string', required: false },
    ],
    activityLog: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }

  it('blanks secret values but keeps key, type and required flag', () => {
    const out = redactSecrets(app)
    expect(out.parameters[0]).toEqual({ id: 'p1', key: 'api_key', value: '', type: 'secret', required: true })
    expect(JSON.stringify(out)).not.toContain('sk_live_123')
  })

  it('leaves non-secret values and the original object untouched', () => {
    const out = redactSecrets(app)
    expect(out.parameters[1].value).toBe('eu')
    expect(app.parameters[0].value).toBe('sk_live_123')
  })
})
