import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { and, eq } from 'drizzle-orm'
import { activityEvents, connectorDownloads, connectorParameters, connectors } from '../../db/schema.js'
import { archiveVersionsOlderThan, getSystemUserId, withSystemActor } from '../../db/versioning.js'
import { decryptSecret } from '../../lib/secrets.js'
import { createTestApp, signUp, TEST_CORS_ORIGIN, TEST_JWT_SECRET, unique } from '../../test/app.js'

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

async function create(body: Record<string, unknown> = {}, as = alice) {
  const res = await as.post('/api/connectors', {
    name: `Shopify Orders ${unique()}`,
    connectorType: 'rest_api',
    endpoint: 'https://api.shop.com/orders',
    ...body,
  })
  expect(res.status).toBe(201)
  return res.body
}

/** The save body for a connector as returned by GET (secrets left untouched). */
function saveBodyFrom(c: any, patch: Record<string, unknown> = {}) {
  return {
    name: c.name,
    description: c.description,
    connectorType: c.connectorType,
    endpoint: c.endpoint,
    expectedVersion: c.currentVersion,
    parameters: c.parameters.map((p: any) =>
      p.type === 'secret'
        ? { id: p.id, key: p.key, type: p.type, required: p.required }
        : { id: p.id, key: p.key, type: p.type, required: p.required, value: p.value },
    ),
    ...patch,
  }
}

describe('auth on connector routes', () => {
  it('rejects missing and invalid tokens with 401 { code, error }', async () => {
    const none = await request(t.app).get('/api/connectors')
    expect(none.status).toBe(401)
    expect(none.body).toMatchObject({ code: 'unauthorized' })
    const bad = await request(t.app).get('/api/connectors').set('Authorization', 'Bearer nope')
    expect(bad.status).toBe(401)
  })

  it('rejects a validly signed token for the system user, and system_default cannot log in', async () => {
    const systemId = await getSystemUserId(t.db)
    const token = jwt.sign({ sub: systemId, username: 'system_default' }, TEST_JWT_SECRET)
    const res = await request(t.app).get('/api/connectors').set('Authorization', `Bearer ${token}`)
    expect(res.status).toBe(401)
    const login = await request(t.app)
      .post('/api/auth/login')
      .send({ username: 'system_default', password: 'whatever123' })
    expect(login.status).toBe(401)
  })

  it('keeps /api/auth/me working', async () => {
    const res = await alice.get('/api/auth/me')
    expect(res.body).toEqual({ username: alice.username })
  })

  it('answers unknown API paths with JSON 404', async () => {
    const res = await alice.get('/api/nope')
    expect(res.status).toBe(404)
    expect(res.body.code).toBe('not_found')
  })

  it('allows the configured CORS origin only', async () => {
    const ok = await request(t.app).get('/api/health').set('Origin', TEST_CORS_ORIGIN)
    expect(ok.headers['access-control-allow-origin']).toBe(TEST_CORS_ORIGIN)
    const other = await request(t.app).get('/api/health').set('Origin', 'https://evil.example')
    expect(other.headers['access-control-allow-origin']).toBeUndefined()
  })
})

describe('POST /api/connectors', () => {
  it('creates version 1, applies the preset, and reports readiness', async () => {
    const c = await create({ applyPreset: true })
    expect(c).toMatchObject({
      connectorType: 'rest_api',
      currentVersion: 1,
      status: 'draft', // required base_url/api_key are empty
      readiness: { hasValidEndpoint: true, missingRequiredCount: 2 },
      createdBy: { username: alice.username },
      updatedBy: { username: alice.username },
    })
    expect(c.parameters.map((p: any) => p.key)).toEqual(['base_url', 'api_key', 'timeout_ms'])
  })

  it('treats secrets as write-only: encrypted at rest, never returned', async () => {
    const c = await create({
      parameters: [{ key: 'api_key', type: 'secret', required: true, value: 'sk_live_123' }],
    })
    expect(c.parameters[0]).toMatchObject({ key: 'api_key', value: null, hasValue: true })
    expect(JSON.stringify(c)).not.toContain('sk_live_123')

    const [row] = await t.db.select().from(connectorParameters).where(eq(connectorParameters.connectorId, c.id))
    expect(row.secretCiphertext).toMatch(/^v1\./)
    expect(row.secretCiphertext).not.toContain('sk_live_123')
    expect(decryptSecret(row.secretCiphertext!, t.secretsKey, c.id)).toBe('sk_live_123')
    // Bound to its connector: the same ciphertext can't be decrypted as another's.
    expect(() => decryptSecret(row.secretCiphertext!, t.secretsKey, crypto.randomUUID())).toThrow()
  })

  it('validates the body with { code: validation_error }', async () => {
    const blank = await alice.post('/api/connectors', { name: '  ', connectorType: 'rest_api' })
    expect(blank.status).toBe(400)
    expect(blank.body).toMatchObject({ code: 'validation_error' })
    const type = await alice.post('/api/connectors', { name: 'x', connectorType: 'REST API' })
    expect(type.status).toBe(400)
  })

  it('rejects malformed JSON', async () => {
    const res = await request(t.app)
      .post('/api/connectors')
      .set('Authorization', `Bearer ${alice.token}`)
      .set('Content-Type', 'application/json')
      .send('{"name":')
    expect(res.status).toBe(400)
    expect(res.body.code).toBe('invalid_json')
  })
})

describe('GET /api/connectors (listing)', () => {
  it('searches name, description and endpoint case-insensitively, with facet counts', async () => {
    const tag = unique()
    await create({ name: `Alpha ${tag}`, connectorType: 'rest_api' })
    await create({ name: 'Beta', description: `about ${tag.toUpperCase()}`, connectorType: 'webhook', endpoint: '' })
    await create({ name: 'Gamma', endpoint: `https://${tag}.example.com/rss`, connectorType: 'rss_atom' })
    await create({ name: 'Unrelated' })

    const res = await alice.get(`/api/connectors?search=${tag}`)
    expect(res.status).toBe(200)
    expect(res.body.total).toBe(3)
    expect(res.body.counts.byType).toEqual({ rest_api: 1, webhook: 1, rss_atom: 1 })
    expect(res.body.counts.byStatus).toEqual({ ready: 2, draft: 1 }) // Beta has no endpoint

    const webhooks = await alice.get(`/api/connectors?search=${tag}&type=webhook`)
    expect(webhooks.body.items.map((c: any) => c.name)).toEqual(['Beta'])
    // facet counts ignore their own filter
    expect(webhooks.body.counts.byType).toEqual({ rest_api: 1, webhook: 1, rss_atom: 1 })

    const drafts = await alice.get(`/api/connectors?search=${tag}&status=draft`)
    expect(drafts.body.items.map((c: any) => c.name)).toEqual(['Beta'])
  })

  it('treats % and _ in the search term literally', async () => {
    const tag = unique()
    await create({ name: `${tag} 100% uptime` })
    await create({ name: `${tag} 1000 uptime` })
    const res = await alice.get(`/api/connectors?search=${encodeURIComponent(`${tag} 100%`)}`)
    expect(res.body.items.map((c: any) => c.name)).toEqual([`${tag} 100% uptime`])
  })

  it('sorts and paginates', async () => {
    const tag = unique()
    for (const n of ['Charlie', 'alpha', 'Bravo']) await create({ name: `${n} ${tag}` })
    const page1 = await alice.get(`/api/connectors?search=${tag}&sort=name_asc&pageSize=2`)
    expect(page1.body.items.map((c: any) => c.name.split(' ')[0])).toEqual(['alpha', 'Bravo'])
    expect(page1.body).toMatchObject({ total: 3, page: 1, pageSize: 2 })
    const page2 = await alice.get(`/api/connectors?search=${tag}&sort=name_asc&pageSize=2&page=2`)
    expect(page2.body.items.map((c: any) => c.name.split(' ')[0])).toEqual(['Charlie'])
    const newest = await alice.get(`/api/connectors?search=${tag}&sort=updated_desc`)
    expect(newest.body.items[0].name).toMatch(/^Bravo/)
  })

  it('is shared across the workspace (decision D1)', async () => {
    const tag = unique()
    await create({ name: `Shared ${tag}` }, alice)
    const res = await bob.get(`/api/connectors?search=${tag}`)
    expect(res.body.items).toHaveLength(1)
  })

  it('rejects invalid query parameters', async () => {
    expect((await alice.get('/api/connectors?pageSize=1000')).status).toBe(400)
    expect((await alice.get('/api/connectors?sort=random')).status).toBe(400)
  })
})

describe('GET /api/connectors/:id', () => {
  it('returns 404 for unknown and malformed ids', async () => {
    expect((await alice.get(`/api/connectors/${crypto.randomUUID()}`)).status).toBe(404)
    expect((await alice.get('/api/connectors/not-a-uuid')).status).toBe(404)
  })
})

describe('PUT /api/connectors/:id (manual save)', () => {
  it('saves the whole config as ONE new version', async () => {
    const c = await create({ applyPreset: true })
    const res = await bob.put(
      `/api/connectors/${c.id}`,
      saveBodyFrom(c, { name: `${c.name} EU`, endpoint: 'https://eu.shop.com/orders', changeNote: 'EU move' }),
    )
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ currentVersion: 2, updatedBy: { username: bob.username } })

    const versions = await alice.get(`/api/connectors/${c.id}/versions`)
    expect(versions.body.items[0]).toMatchObject({
      version: 2,
      changeKind: 'update',
      changedFields: ['name', 'endpoint'],
      changeNote: 'EU move',
      summary: 'Updated name and endpoint',
      createdBy: { username: bob.username },
    })
  })

  it('does not create a version when nothing changed', async () => {
    const c = await create()
    const res = await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c))
    expect(res.body.currentVersion).toBe(1)
  })

  it('returns 409 conflict with the current version for a stale expectedVersion', async () => {
    const c = await create()
    await bob.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { name: `${c.name} (bob)` }))
    const stale = await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { name: `${c.name} (alice)` }))
    expect(stale.status).toBe(409)
    expect(stale.body).toMatchObject({ code: 'conflict', currentVersion: 2 })
    expect((await alice.get(`/api/connectors/${c.id}`)).body.name).toBe(`${c.name} (bob)`)
  })

  it('keeps, rotates and clears secrets (rotation → activity event, not a version)', async () => {
    const c = await create({ parameters: [{ key: 'api_key', type: 'secret', required: true, value: 'one' }] })

    const kept = await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { description: 'kept' }))
    expect(kept.body.parameters[0]).toMatchObject({ hasValue: true })
    expect(kept.body.currentVersion).toBe(2)

    const p = kept.body.parameters[0]
    const rotated = await alice.put(
      `/api/connectors/${c.id}`,
      saveBodyFrom(kept.body, { parameters: [{ id: p.id, key: 'api_key', type: 'secret', required: true, value: 'two' }] }),
    )
    expect(rotated.body.currentVersion).toBe(2) // same config, no version
    const activity = await alice.get(`/api/connectors/${c.id}/activity`)
    expect(activity.body.items[0]).toMatchObject({ kind: 'event', action: 'Rotated secret "api_key"', user: alice.username })
    const [row] = await t.db.select().from(connectorParameters).where(eq(connectorParameters.connectorId, c.id))
    expect(decryptSecret(row.secretCiphertext!, t.secretsKey, c.id)).toBe('two')

    const cleared = await alice.put(
      `/api/connectors/${c.id}`,
      saveBodyFrom(rotated.body, { parameters: [{ id: p.id, key: 'api_key', type: 'secret', required: true, value: null }] }),
    )
    expect(cleared.body.parameters[0].hasValue).toBe(false)
    expect(cleared.body.status).toBe('draft')
    expect(cleared.body.currentVersion).toBe(3)
  })

  it('keeps parameter ids it owns and ignores foreign ones', async () => {
    const a = await create({ parameters: [{ key: 'a', type: 'string', value: '1' }] })
    const b = await create({ parameters: [{ key: 'b', type: 'string', value: '1' }] })
    const res = await alice.put(
      `/api/connectors/${a.id}`,
      saveBodyFrom(a, {
        parameters: [
          { id: a.parameters[0].id, key: 'a', type: 'string', value: '2' },
          { id: b.parameters[0].id, key: 'stolen', type: 'string', value: 'x' },
        ],
      }),
    )
    expect(res.status).toBe(200)
    expect(res.body.parameters[0].id).toBe(a.parameters[0].id)
    expect(res.body.parameters[1].id).not.toBe(b.parameters[0].id)
    expect((await alice.get(`/api/connectors/${b.id}`)).body.parameters[0].key).toBe('b')
  })

  it('404s for deleted connectors', async () => {
    const c = await create()
    await alice.del(`/api/connectors/${c.id}`)
    expect((await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c))).status).toBe(404)
  })
})

describe('DELETE /api/connectors/:id (soft delete)', () => {
  it('hides the connector but keeps history and records who deleted it', async () => {
    const tag = unique()
    const c = await create({ name: `Doomed ${tag}` })
    expect((await bob.del(`/api/connectors/${c.id}`)).status).toBe(204)
    expect((await alice.get(`/api/connectors/${c.id}`)).status).toBe(404)
    expect((await alice.get(`/api/connectors?search=${tag}`)).body.total).toBe(0)
    expect((await bob.del(`/api/connectors/${c.id}`)).status).toBe(404)

    const [row] = await t.db.select().from(connectors).where(eq(connectors.id, c.id))
    expect(row.deletedBy).toBe(bob.id)
    const events = await t.db.select().from(activityEvents).where(eq(activityEvents.connectorId, c.id))
    expect(events).toMatchObject([{ action: 'Deleted connector', version: 1, userId: bob.id }])
  })
})

describe('versions', () => {
  it('lists versions newest first with live download counts, and pages with beforeVersion', async () => {
    const c = await create()
    const v2 = await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { description: 'v2' }))
    await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(v2.body, { description: 'v3' }))
    await t.db.insert(connectorDownloads).values([
      { connectorId: c.id, version: 1, userId: bob.id, format: 'zip', sizeBytes: 1 },
      { connectorId: c.id, version: 1, userId: bob.id, format: 'zip', sizeBytes: 1 },
    ])
    const page = await alice.get(`/api/connectors/${c.id}/versions?limit=2`)
    expect(page.body.items.map((v: any) => v.version)).toEqual([3, 2])
    expect(page.body.nextBeforeVersion).toBe(2)
    const rest = await alice.get(`/api/connectors/${c.id}/versions?limit=2&beforeVersion=2`)
    expect(rest.body.items).toMatchObject([{ version: 1, summary: 'Created connector', downloadCount: 2, archived: false }])
  })

  it('returns a version snapshot without secret values, and 404 for unknown versions', async () => {
    const c = await create({ parameters: [{ key: 'api_key', type: 'secret', value: 'hidden' }] })
    const res = await alice.get(`/api/connectors/${c.id}/versions/1`)
    expect(res.body.config).toMatchObject({ name: c.name, connectorType: 'rest_api' })
    expect(res.body.config.parameters[0]).toMatchObject({ key: 'api_key', value: null, hasValue: true })
    expect(JSON.stringify(res.body)).not.toContain('hidden')
    expect((await alice.get(`/api/connectors/${c.id}/versions/9`)).status).toBe(404)
  })

  it('restores an old version as a new version (and checks expectedVersion)', async () => {
    const c = await create()
    const v2 = await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { name: 'Renamed' }))
    const stale = await alice.post(`/api/connectors/${c.id}/versions/1/restore`, { expectedVersion: 1 })
    expect(stale.status).toBe(409)
    const res = await bob.post(`/api/connectors/${c.id}/versions/1/restore`, { expectedVersion: v2.body.currentVersion })
    expect(res.body).toMatchObject({ name: c.name, currentVersion: 3, updatedBy: { username: bob.username } })
    const [latest] = (await alice.get(`/api/connectors/${c.id}/versions`)).body.items
    expect(latest).toMatchObject({ changeKind: 'restore', restoredFromVersion: 1, summary: 'Restored version 1' })
  })

  it('serves archived versions as 410 with their frozen download count', async () => {
    const c = await create()
    await t.db.insert(connectorDownloads).values({ connectorId: c.id, version: 1, userId: bob.id, format: 'zip', sizeBytes: 1 })
    await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { description: 'v2' }))
    await sleep(300)
    await withSystemActor(t.db, (tx) => archiveVersionsOlderThan(tx, '100 milliseconds'))

    const gone = await alice.get(`/api/connectors/${c.id}/versions/1`)
    expect(gone.status).toBe(410)
    expect(gone.body).toMatchObject({ code: 'version_archived', version: { version: 1, archived: true, downloadCount: 1 } })
    const list = await alice.get(`/api/connectors/${c.id}/versions`)
    expect(list.body.items.map((v: any) => [v.version, v.archived, v.downloadCount])).toEqual([
      [2, false, 0],
      [1, true, 1],
    ])
    const restore = await alice.post(`/api/connectors/${c.id}/versions/1/restore`, { expectedVersion: 2 })
    expect(restore.status).toBe(410)
    expect(restore.body.code).toBe('version_archived')
  })
})

describe('GET /api/connectors/:id/activity', () => {
  it('merges versions and events newest first, with a cursor', async () => {
    const c = await create()
    await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { endpoint: 'https://x.io/feed' }))
    await t.db.insert(activityEvents).values({ connectorId: c.id, userId: bob.id, action: 'Downloaded ZIP (version 2)', version: 2 })
    const all = await alice.get(`/api/connectors/${c.id}/activity`)
    expect(all.body.items.map((e: any) => e.action)).toEqual([
      'Downloaded ZIP (version 2)',
      'Updated endpoint',
      'Created connector',
    ])
    const first = await alice.get(`/api/connectors/${c.id}/activity?limit=1`)
    const next = await alice.get(`/api/connectors/${c.id}/activity?limit=5&before=${first.body.nextBefore}`)
    expect(next.body.items.map((e: any) => e.action)).toEqual(['Updated endpoint', 'Created connector'])
  })
})

describe('POST /api/connectors/:id/purge', () => {
  it('is refused for someone other than the creator', async () => {
    const c = await create({}, alice)
    const res = await bob.post(`/api/connectors/${c.id}/purge`)
    expect(res.status).toBe(403)
    expect(res.body.code).toBe('not_creator')
  })

  it('permanently removes the connector and its history for the creator', async () => {
    const c = await create({}, alice)
    expect((await alice.post(`/api/connectors/${c.id}/purge`)).status).toBe(204)
    expect((await alice.get(`/api/connectors/${c.id}`)).status).toBe(404)
    expect(await t.db.$count(connectors, eq(connectors.id, c.id))).toBe(0)
  })
})

describe('POST /api/connectors/import (one-time browser migration)', () => {
  const legacy = (key: string) => ({
    id: key,
    name: 'Legacy Feed',
    description: 'from localStorage',
    connectorType: 'RSS / Atom',
    endpoint: 'https://legacy.example.com/rss',
    parameters: [
      { id: 'p1', key: 'feed_url', value: 'https://legacy.example.com/rss', type: 'string', required: true },
      { id: 'p2', key: 'token', value: 'legacy-secret', type: 'secret', required: false },
    ],
    activityLog: [{ user: 'someone', action: 'Created app' }], // ignored
  })

  it('imports legacy apps (labels → slugs, secrets encrypted) and is idempotent', async () => {
    const key = crypto.randomUUID()
    const first = await alice.post('/api/connectors/import', { connectors: [legacy(key), { id: crypto.randomUUID() }] })
    expect(first.status).toBe(200)
    expect(first.body.imported).toHaveLength(2)
    const id = first.body.imported[0].id

    const c = (await alice.get(`/api/connectors/${id}`)).body
    expect(c).toMatchObject({ name: 'Legacy Feed', connectorType: 'rss_atom', status: 'ready' })
    expect(c.parameters[1]).toMatchObject({ key: 'token', value: null, hasValue: true })
    const blank = (await alice.get(`/api/connectors/${first.body.imported[1].id}`)).body
    expect(blank).toMatchObject({ name: 'Imported connector', connectorType: 'custom' })

    const [v1] = (await alice.get(`/api/connectors/${id}/versions`)).body.items
    expect(v1).toMatchObject({ changeKind: 'import', changeNote: 'Imported from browser storage' })

    const again = await bob.post('/api/connectors/import', { connectors: [legacy(key)] })
    expect(again.body).toEqual({ imported: [], skipped: [{ importKey: key, id }] })
  })

  it('validates the payload', async () => {
    expect((await alice.post('/api/connectors/import', { connectors: [] })).status).toBe(400)
  })
})

describe('GET /api/analytics/dataset', () => {
  it('returns live connectors with masked parameters and their activity', async () => {
    const c = await create({ parameters: [{ key: 'api_key', type: 'secret', value: 'zzz' }] })
    const res = await alice.get('/api/analytics/dataset')
    const mine = res.body.connectors.find((x: any) => x.id === c.id)
    expect(mine.parameters[0]).toMatchObject({ value: null, hasValue: true })
    expect(mine.activity).toMatchObject([{ user: alice.username, action: 'Created connector' }])
    expect(JSON.stringify(res.body)).not.toContain('zzz')
  })
})

describe('activity rows for downloads keep pointing at archived versions', () => {
  it('keeps the FK intact after archiving (decision 2)', async () => {
    const c = await create()
    await t.db.insert(activityEvents).values({ connectorId: c.id, userId: alice.id, action: 'Downloaded ZIP (version 1)', version: 1 })
    await alice.put(`/api/connectors/${c.id}`, saveBodyFrom(c, { description: 'v2' }))
    await sleep(300)
    await withSystemActor(t.db, (tx) => archiveVersionsOlderThan(tx, '100 milliseconds'))
    const rows = await t.db
      .select()
      .from(activityEvents)
      .where(and(eq(activityEvents.connectorId, c.id), eq(activityEvents.version, 1)))
    expect(rows).toHaveLength(1)
  })
})
