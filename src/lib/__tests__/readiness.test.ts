import { describe, expect, it } from 'vitest'
import { connectorReadiness, envVarName, isValidEndpoint } from '../readiness'
import type { Parameter } from '../../types'

// Same cases as server/src/db/__tests__/integrity.test.ts (connector_overview),
// so the browser and the database agree on Ready vs Draft.

const p = (overrides: Partial<Parameter>): Parameter => ({
  id: crypto.randomUUID(),
  key: 'k',
  value: '',
  type: 'string',
  required: false,
  ...overrides,
})

describe('connectorReadiness', () => {
  it('is ready with a valid endpoint and every required parameter filled', () => {
    const r = connectorReadiness({
      endpoint: 'https://api.shop.com/orders',
      parameters: [
        p({ key: 'base_url', required: true, value: 'https://api.shop.com' }),
        p({ key: 'api_key', type: 'secret', required: true, value: 'c' }),
        p({ key: 'timeout_ms', type: 'number' }),
      ],
    })
    expect(r.status).toBe('ready')
  })

  it.each([
    ['empty endpoint', '', [], 'hasValidEndpoint'],
    ['endpoint without scheme', 'api.shop.com/orders', [], 'hasValidEndpoint'],
    ['required string left blank', 's3://bucket/file.csv', [p({ key: 'path', required: true, value: '  ' })], 'missingRequired'],
    ['required secret not set', 'https://x.io', [p({ key: 'api_key', type: 'secret', required: true })], 'missingRequired'],
    ['blank key', 'https://x.io', [p({ key: '  ', value: 'v' })], 'blankKeys'],
    ['keys collide as env vars', 'https://x.io', [p({ key: 'api-key' }), p({ key: 'API_KEY' })], 'duplicateEnvNames'],
  ] as const)('is draft when: %s', (_label, endpoint, parameters, failing) => {
    const r = connectorReadiness({ endpoint, parameters: [...parameters] })
    expect(r.status).toBe('draft')
    if (failing === 'hasValidEndpoint') expect(r.hasValidEndpoint).toBe(false)
    else expect(r[failing]).toHaveLength(1)
  })
})

describe('envVarName', () => {
  it('matches the SQL connector_env_var_name() rule', () => {
    expect(['api_key', 'base-url', '  Timeout ms ', '--'].map(envVarName)).toEqual([
      'API_KEY',
      'BASE_URL',
      'TIMEOUT_MS',
      '',
    ])
  })
})

describe('isValidEndpoint', () => {
  it.each(['https://a.io', 'http://localhost:8080/x', 's3://bucket/key', 'ftp://host'])('accepts %s', (url) => {
    expect(isValidEndpoint(url)).toBe(true)
  })
  it.each(['', 'example.com', 'https://', 'https:// spaced.io', '//host'])('rejects "%s"', (url) => {
    expect(isValidEndpoint(url)).toBe(false)
  })
})
