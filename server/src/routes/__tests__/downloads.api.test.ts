import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import { strFromU8, unzipSync } from 'fflate'
import { eq, sql } from 'drizzle-orm'
import { activityEvents, connectorDownloads } from '../../db/schema.js'
import { archiveVersionsOlderThan, withSystemActor } from '../../db/versioning.js'
import { createTestApp, signUp, TEST_CORS_ORIGIN, unique } from '../../test/app.js'

let t: ReturnType<typeof createTestApp>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>

beforeAll(async () => {
  t = createTestApp()
  alice = await signUp(t.app, 'alice')
  bob = await signUp(t.app, 'bob')
})
afterAll(() => t.close())

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** supertest: collect a binary body as a Buffer. */
function binary(res: request.Response, cb: (err: Error | null, body: Buffer) => void) {
  const chunks: Buffer[] = []
  res.on('data', (c: Buffer) => chunks.push(c))
  res.on('end', () => cb(null, Buffer.concat(chunks)))
}

async function downloadZip(id: string, as = alice, query = '') {
  const res = await request(t.app)
    .get(`/api/connectors/${id}/download.zip${query}`)
    .set('Authorization', `Bearer ${as.token}`)
    .buffer(true)
    .parse(binary)
  return res
}

/** Recording happens on 'finish', just after the response; poll for it. */
async function waitForDownloads(id: string, n: number) {
  for (let i = 0; i < 50; i++) {
    const count = await t.db.$count(connectorDownloads, eq(connectorDownloads.connectorId, id))
    if (count >= n) return count
    await sleep(20)
  }
  throw new Error(`expected ${n} downloads for ${id}`)
}

const SCRIPTS = [
  { filename: 'fetch.py', language: 'python', content: 'import os\nprint(os.environ["BASE_URL"])\n' },
  { filename: 'transform.js', language: 'javascript', content: 'console.log(process.env.BASE_URL)\n' },
]

async function create(body: Record<string, unknown> = {}) {
  const res = await alice.post('/api/connectors', {
    name: `Shopify Orders ${unique()}`,
    connectorType: 'rest_api',
    endpoint: 'https://api.shop.com/orders',
    parameters: [
      { key: 'base_url', type: 'string', required: true, value: 'https://api.shop.com' },
      { key: 'api_key', type: 'secret', required: true, value: 'sk_live_top_secret' },
    ],
    scripts: SCRIPTS,
    ...body,
  })
  expect(res.status).toBe(201)
  return res.body
}

const saveBody = (c: any, patch: Record<string, unknown> = {}) => ({
  name: c.name,
  description: c.description,
  connectorType: c.connectorType,
  endpoint: c.endpoint,
  expectedVersion: c.currentVersion,
  parameters: c.parameters.map((p: any) =>
    p.type === 'secret' ? { id: p.id, key: p.key, type: p.type, required: p.required } : { ...p, hasValue: undefined },
  ),
  scripts: c.scripts,
  ...patch,
})

describe('scripts via the API', () => {
  it('creates and returns scripts with the connector', async () => {
    const c = await create()
    expect(c.scriptCount).toBe(2)
    expect(c.scripts.map((s: any) => [s.filename, s.language])).toEqual([
      ['fetch.py', 'python'],
      ['transform.js', 'javascript'],
    ])
  })

  it('versions script edits, and snapshots include them', async () => {
    const c = await create()
    const edited = c.scripts.map((s: any, i: number) => (i === 0 ? { ...s, content: 'print("v2")\n' } : s))
    const res = await alice.put(`/api/connectors/${c.id}`, saveBody(c, { scripts: edited }))
    expect(res.body.currentVersion).toBe(2)
    expect(res.body.scripts[0]).toMatchObject({ id: c.scripts[0].id, content: 'print("v2")\n' })
    const [latest] = (await alice.get(`/api/connectors/${c.id}/versions`)).body.items
    expect(latest).toMatchObject({ changedFields: ['scripts'], summary: 'Updated scripts' })
    const v1 = await alice.get(`/api/connectors/${c.id}/versions/1`)
    expect(v1.body.config.scripts[0].content).toBe(SCRIPTS[0].content)
  })

  it.each([
    ['an unsafe file name', [{ filename: '../x.py', language: 'python', content: '' }]],
    ['a mismatched extension', [{ filename: 'x.js', language: 'python', content: '' }]],
    ['duplicate names', [
      { filename: 'a.py', language: 'python', content: '' },
      { filename: 'A.py', language: 'python', content: '' },
    ]],
    ['more than 10 scripts', Array.from({ length: 11 }, (_, i) => ({ filename: `s${i}.js`, language: 'javascript', content: '' }))],
    ['a script over 64 KB', [{ filename: 'big.js', language: 'javascript', content: 'x'.repeat(64 * 1024 + 1) }]],
  ])('rejects %s with 400 validation_error', async (_label, scripts) => {
    const res = await alice.post('/api/connectors', { name: 'x', connectorType: 'custom', scripts })
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('validation_error')
  })
})

describe('GET /api/connectors/:id/package (preview)', () => {
  it('lists the files, sizes, version and warnings without counting a download', async () => {
    const c = await create({ parameters: [{ key: 'api_key', type: 'secret', required: true }] })
    const res = await alice.get(`/api/connectors/${c.id}/package`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      version: 1,
      savedBy: alice.username,
      filename: expect.stringMatching(/^shopify-orders-.*-v1\.zip$/),
      status: 'draft',
      warnings: [{ code: 'required_missing', detail: 'api_key' }],
      secretKeys: ['api_key'],
    })
    expect(res.body.files.map((f: any) => f.path)).toEqual([
      'connector.json',
      'parameters.schema.json',
      '.env.example',
      'README.md',
      'scripts/fetch.py',
      'scripts/transform.js',
    ])
    expect(res.body.zipSize).toBeGreaterThan(0)
    const noReadme = await alice.get(`/api/connectors/${c.id}/package?readme=false`)
    expect(noReadme.body.files.map((f: any) => f.path)).not.toContain('README.md')
    await sleep(100)
    expect(await t.db.$count(connectorDownloads, eq(connectorDownloads.connectorId, c.id))).toBe(0)
  })
})

describe('GET /api/connectors/:id/download.zip', () => {
  it('streams the current version as a ZIP with scripts and no secret values, then records it', async () => {
    const c = await create()
    const res = await downloadZip(c.id)
    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toBe('application/zip')
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="shopify-orders-.*-v1\.zip"/)
    expect(res.headers['x-connector-version']).toBe('1')

    const entries = unzipSync(new Uint8Array(res.body))
    const paths = Object.keys(entries)
    expect(paths.every((p) => p.startsWith(paths[0].split('/')[0] + '/'))).toBe(true)
    expect(paths.map((p) => p.split('/').slice(1).join('/'))).toContain('scripts/fetch.py')
    const all = Object.values(entries).map((b) => strFromU8(b)).join('\n')
    expect(all).not.toContain('sk_live_top_secret')
    expect(all).toContain('API_KEY=')

    await waitForDownloads(c.id, 1)
    const [row] = await t.db.select().from(connectorDownloads).where(eq(connectorDownloads.connectorId, c.id))
    expect(row).toMatchObject({ version: 1, userId: alice.id, format: 'zip', sizeBytes: res.body.length })
    const events = await t.db.select().from(activityEvents).where(eq(activityEvents.connectorId, c.id))
    expect(events.map((e) => e.action)).toEqual(['Downloaded ZIP (version 1)'])
  })

  it('has already recorded the download when the response completes (read-your-writes)', async () => {
    const c = await create()
    await downloadZip(c.id)
    // No polling: the server records before ending the response.
    expect(await t.db.$count(connectorDownloads, eq(connectorDownloads.connectorId, c.id))).toBe(1)
    const metrics = await alice.get(`/api/connectors/${c.id}/metrics/downloads?range=7d`)
    expect(metrics.body.total).toBe(1)
  })

  it('is byte-identical for the same version, and reflects a new version after a save', async () => {
    const c = await create()
    const a = await downloadZip(c.id)
    const b = await downloadZip(c.id, bob)
    expect(Buffer.compare(a.body, b.body)).toBe(0)
    await alice.put(`/api/connectors/${c.id}`, saveBody(c, { description: 'v2' }))
    const v2 = await downloadZip(c.id)
    expect(v2.headers['x-connector-version']).toBe('2')
    expect(Buffer.compare(a.body, v2.body)).not.toBe(0)
    await waitForDownloads(c.id, 3)
  })

  it('exposes Content-Disposition to the browser (CORS)', async () => {
    const c = await create()
    const res = await request(t.app)
      .get(`/api/connectors/${c.id}/download.zip`)
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Origin', TEST_CORS_ORIGIN)
    expect(res.headers['access-control-expose-headers']).toContain('Content-Disposition')
  })

  it('404s for unknown or deleted connectors and requires auth', async () => {
    expect((await downloadZip(crypto.randomUUID())).status).toBe(404)
    const c = await create()
    await alice.del(`/api/connectors/${c.id}`)
    expect((await downloadZip(c.id)).status).toBe(404)
    expect((await request(t.app).get(`/api/connectors/${c.id}/download.zip`)).status).toBe(401)
  })
})

describe('GET /api/connectors/:id/download.json', () => {
  it('exports connector.json and records it as format json', async () => {
    const c = await create()
    const res = await alice.get(`/api/connectors/${c.id}/download.json`)
    expect(res.headers['content-disposition']).toMatch(/\.connector\.json"$/)
    expect(res.body).toMatchObject({ schemaVersion: 1, version: 1, name: c.name })
    expect(JSON.stringify(res.body)).not.toContain('sk_live_top_secret')
    await waitForDownloads(c.id, 1)
    const [row] = await t.db.select().from(connectorDownloads).where(eq(connectorDownloads.connectorId, c.id))
    expect(row.format).toBe('json')
  })
})

describe('download metrics', () => {
  it('reports totals, unique users, last download, versions, formats and a zero-filled daily series', async () => {
    const c = await create()
    await downloadZip(c.id, alice)
    await downloadZip(c.id, bob)
    await alice.get(`/api/connectors/${c.id}/download.json`)
    const saved = await alice.put(`/api/connectors/${c.id}`, saveBody(c, { description: 'v2' }))
    await downloadZip(c.id, bob)
    await waitForDownloads(c.id, 4)

    const res = await alice.get(`/api/connectors/${c.id}/metrics/downloads?range=7d&tz=Europe/Berlin`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      range: '7d',
      timeZone: 'Europe/Berlin',
      currentVersion: saved.body.currentVersion,
      total: 4,
      previousTotal: 0,
      uniqueUsers: 2,
      onLatestVersion: 0.25,
      lastDownload: { user: bob.username, version: 2, format: 'zip' },
      byVersion: [
        { version: 2, count: 1, archived: false },
        { version: 1, count: 3, archived: false },
      ],
      byFormat: { zip: 3, json: 1 },
    })
    expect(res.body.daily).toHaveLength(7)
    expect(res.body.daily.reduce((sum: number, d: any) => sum + d.count, 0)).toBe(4)
    expect(res.body.daily[6].count).toBe(4) // today
    // alice: 1 zip + 1 json, bob: 2 zips; ties are broken by name.
    expect(res.body.topUsers).toEqual([
      { username: alice.username, count: 2 },
      { username: bob.username, count: 2 },
    ])
  })

  it('marks downloads of archived versions in the breakdown', async () => {
    const c = await create()
    await downloadZip(c.id)
    await waitForDownloads(c.id, 1)
    await alice.put(`/api/connectors/${c.id}`, saveBody(c, { description: 'v2' }))
    await sleep(300)
    await withSystemActor(t.db, (tx) => archiveVersionsOlderThan(tx, '100 milliseconds'))
    const res = await alice.get(`/api/connectors/${c.id}/metrics/downloads?range=all`)
    expect(res.body.byVersion).toEqual([{ version: 1, count: 1, archived: true }])
    expect(res.body.previousTotal).toBeNull()
  })

  it('rejects unknown time zones and ranges', async () => {
    const c = await create()
    expect((await alice.get(`/api/connectors/${c.id}/metrics/downloads?tz=Mars/Olympus`)).status).toBe(400)
    expect((await alice.get(`/api/connectors/${c.id}/metrics/downloads?range=1y`)).status).toBe(400)
  })

  it('lists raw download events (paged) and exports them as CSV', async () => {
    const c = await create()
    await downloadZip(c.id, alice)
    await downloadZip(c.id, bob)
    await waitForDownloads(c.id, 2)
    const page = await alice.get(`/api/connectors/${c.id}/downloads?limit=1`)
    expect(page.body.items).toMatchObject([{ user: bob.username, version: 1, format: 'zip' }])
    expect(page.body.nextBefore).not.toBeNull()
    const csv = await alice.get(`/api/connectors/${c.id}/downloads.csv`)
    expect(csv.headers['content-type']).toMatch(/text\/csv/)
    expect(csv.text.trim().split('\n')).toHaveLength(3)
    expect(csv.text.split('\n')[0]).toBe('downloaded_at,user,version,format,size_bytes')
  })

  it('adds downloads30d + a 30-day trend to the list, sortable by downloads', async () => {
    const tag = unique()
    const popular = await create({ name: `Popular ${tag}` })
    const quiet = await create({ name: `Quiet ${tag}` })
    await downloadZip(popular.id)
    await downloadZip(popular.id, bob)
    await downloadZip(quiet.id)
    await waitForDownloads(popular.id, 2)
    await waitForDownloads(quiet.id, 1)

    const res = await alice.get(`/api/connectors?search=${tag}&sort=downloads_desc&tz=America/New_York`)
    expect(res.body.items.map((c: any) => [c.name.split(' ')[0], c.downloads30d])).toEqual([
      ['Popular', 2],
      ['Quiet', 1],
    ])
    const trend = res.body.items[0].downloadsTrend
    expect(trend).toHaveLength(30)
    expect(trend.reduce((a: number, b: number) => a + b, 0)).toBe(2) // reconciles with downloads30d
  })

  it('workspace metrics reconcile with per-connector totals', async () => {
    const before = (await alice.get('/api/metrics/downloads?range=30d')).body
    const c = await create()
    await downloadZip(c.id, alice)
    await downloadZip(c.id, bob)
    await waitForDownloads(c.id, 2)
    const after = (await alice.get('/api/metrics/downloads?range=30d')).body
    const mine = (await alice.get(`/api/connectors/${c.id}/metrics/downloads?range=30d`)).body
    expect(after.total - before.total).toBe(mine.total)
    expect(after.daily).toHaveLength(30)
    expect(after.previousDaily).toHaveLength(30)
    expect(after.daily.reduce((s: number, d: any) => s + d.count, 0)).toBe(after.total)
    expect(after.topConnectors.length).toBeGreaterThan(0)
    expect(after.liveConnectors).toBeGreaterThanOrEqual(after.connectorsDownloaded)
    expect(after).toHaveProperty('neverDownloaded.total')

    // Deleting a connector removes its downloads from workspace figures.
    await alice.del(`/api/connectors/${c.id}`)
    const afterDelete = (await alice.get('/api/metrics/downloads?range=30d')).body
    expect(after.total - afterDelete.total).toBe(2)
  })
})

describe('database guard: downloads always reference the exact version', () => {
  it('rejects a download row for a version that does not exist', async () => {
    const c = await create()
    await expect(
      t.db.execute(sql`INSERT INTO connector_downloads (connector_id, version, user_id, format, size_bytes)
                       VALUES (${c.id}, 99, ${alice.id}, 'zip', 1)`),
    ).rejects.toThrow()
  })
})
