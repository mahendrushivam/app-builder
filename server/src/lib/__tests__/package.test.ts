import { describe, expect, it } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { buildZip, envVarName, manifestJson, packageBaseName, packageFiles, packageWarnings, slugify } from '../package.js'
import type { PackageSource } from '../package.js'

const src: PackageSource = {
  connectorId: '6c1f0e0a-0000-4000-8000-000000000001',
  name: 'Shopify Orders',
  description: 'Orders & fulfilment events',
  connectorType: 'rest_api',
  endpoint: 'https://api.shop.com/orders',
  version: 8,
  configHash: 'ab'.repeat(32),
  savedAt: new Date('2026-11-30T13:42:00Z'),
  savedBy: 'priya',
  parameters: [
    { id: 'p1', key: 'base_url', type: 'string', required: true, value: 'https://api.shop.com', hasValue: true },
    { id: 'p2', key: 'api_key', type: 'secret', required: true, value: null, hasValue: true },
    { id: 'p3', key: 'timeout ms', type: 'number', required: false, value: '30000', hasValue: true },
    { id: 'p4', key: 'user agent', type: 'string', required: false, value: 'App Builder #1', hasValue: true },
  ],
  scripts: [
    { id: 's1', filename: 'fetch.py', language: 'python', content: 'import os\nprint(os.environ["BASE_URL"])\n' },
    { id: 's2', filename: 'transform.js', language: 'javascript', content: 'console.log(process.env.BASE_URL)\n' },
  ],
}

const file = (path: string) => packageFiles(src).find((f) => f.path === path)!.content

describe('package files', () => {
  it('contains the manifest, schema, env example, README and each script under scripts/', () => {
    expect(packageFiles(src).map((f) => f.path)).toEqual([
      'connector.json',
      'parameters.schema.json',
      '.env.example',
      'README.md',
      'scripts/fetch.py',
      'scripts/transform.js',
    ])
    expect(packageFiles(src, { includeReadme: false }).map((f) => f.path)).not.toContain('README.md')
  })

  it('writes a manifest with secrets as null and script paths', () => {
    const m = JSON.parse(file('connector.json'))
    expect(m).toMatchObject({
      schemaVersion: 1,
      connectorType: 'rest_api',
      connectorTypeLabel: 'REST API',
      version: 8,
      configHash: `sha256:${'ab'.repeat(32)}`,
      savedBy: 'priya',
      scripts: [
        { path: 'scripts/fetch.py', language: 'python' },
        { path: 'scripts/transform.js', language: 'javascript' },
      ],
    })
    expect(m.parameters[1]).toEqual({ key: 'api_key', envVar: 'API_KEY', type: 'secret', required: true, value: null, secret: true })
    expect(manifestJson(src)).toBe(file('connector.json'))
  })

  it('writes .env.example with blank secrets and quoted values where needed', () => {
    const env = file('.env.example')
    expect(env).toContain('BASE_URL=https://api.shop.com\n')
    expect(env).toMatch(/# api_key \(secret, required\): secret, set it in your environment\nAPI_KEY=\n/)
    expect(env).toContain('TIMEOUT_MS=30000\n')
    expect(env).toContain('USER_AGENT="App Builder #1"\n')
  })

  it('describes the configuration as JSON Schema keyed by env var', () => {
    const schema = JSON.parse(file('parameters.schema.json'))
    expect(schema.properties).toMatchObject({
      BASE_URL: { type: 'string' },
      API_KEY: { type: 'string', writeOnly: true },
      TIMEOUT_MS: { type: 'number' },
    })
    expect(schema.required).toEqual(['BASE_URL', 'API_KEY'])
  })

  it('documents setup, parameters and how to run each script in the README', () => {
    const readme = file('README.md')
    expect(readme).toContain('# Shopify Orders')
    expect(readme).toContain('python3 scripts/fetch.py')
    expect(readme).toContain('node scripts/transform.js')
    expect(readme).toContain('| `api_key` | `API_KEY` | secret | yes | *(secret: set in your environment)* |')
  })
})

describe('buildZip', () => {
  it('puts every file under a <slug>/ folder and round-trips', () => {
    const entries = unzipSync(buildZip(src))
    expect(Object.keys(entries)).toEqual([
      'shopify-orders/connector.json',
      'shopify-orders/parameters.schema.json',
      'shopify-orders/.env.example',
      'shopify-orders/README.md',
      'shopify-orders/scripts/fetch.py',
      'shopify-orders/scripts/transform.js',
    ])
    expect(strFromU8(entries['shopify-orders/scripts/fetch.py'])).toBe(src.scripts[0].content)
  })

  it('is deterministic: the same version produces byte-identical ZIPs', () => {
    expect(Buffer.from(buildZip(src)).equals(Buffer.from(buildZip(structuredClone(src))))).toBe(true)
  })

  it('names packages <slug>-v<version>', () => {
    expect(packageBaseName(src)).toBe('shopify-orders-v8')
    expect(slugify('  ***  ')).toBe('connector')
  })
})

describe('packageWarnings', () => {
  it('is empty for a Ready version', () => {
    expect(packageWarnings(src)).toEqual([])
  })

  it('reports what keeps a version from being Ready (same rule as the DB view)', () => {
    const draft: PackageSource = {
      ...src,
      endpoint: 'not-a-url',
      parameters: [
        { id: 'a', key: 'api_key', type: 'secret', required: true, value: null, hasValue: false },
        { id: 'b', key: 'API-KEY', type: 'string', required: false, value: '', hasValue: false },
        { id: 'c', key: '  ', type: 'string', required: false, value: 'x', hasValue: true },
      ],
    }
    expect(packageWarnings(draft)).toEqual([
      { code: 'endpoint' },
      { code: 'required_missing', detail: 'api_key' },
      { code: 'blank_keys', detail: '1' },
      { code: 'duplicate_keys', detail: 'API_KEY' },
    ])
    expect(envVarName('API-KEY')).toBe('API_KEY')
  })
})
