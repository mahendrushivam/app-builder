import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq, TransactionRollbackError } from 'drizzle-orm'
import {
  activityEvents,
  connectorDownloads,
  connectorOverview,
  connectorParameters,
  connectors,
} from '../schema.js'
import { withActor } from '../versioning.js'
import type { Database } from '../versioning.js'
import { connectTestDb, createConnector, createUser, expectSqlState, sql } from '../../test/db.js'
import type { ParamInput } from '../../test/db.js'

let db: Database
let close: () => Promise<void>
let user: number

beforeAll(async () => {
  const conn = connectTestDb()
  db = conn.db
  close = () => conn.client.end()
  user = await createUser(db, 'integrity')
})

afterAll(() => close())

async function overviewFor(endpoint: string, params: ParamInput[]) {
  const id = await createConnector(db, user, { endpoint }, params)
  const [row] = await db.select().from(connectorOverview).where(eq(connectorOverview.id, id))
  return row
}

describe('connector_overview: the Ready/Draft rule', () => {
  it('is ready with a valid endpoint and every required parameter filled', async () => {
    const row = await overviewFor('https://api.shop.com/orders', [
      { key: 'base_url', required: true, value: 'https://api.shop.com' },
      { key: 'api_key', type: 'secret', required: true, secretCiphertext: 'c' },
      { key: 'timeout_ms', type: 'number' }, // optional + empty is fine
    ])
    expect(row).toMatchObject({ status: 'ready', parameterCount: 3, missingRequiredCount: 0, hasValidEndpoint: true })
  })

  it.each([
    ['empty endpoint', '', [], { hasValidEndpoint: false }],
    ['endpoint without scheme', 'api.shop.com/orders', [], { hasValidEndpoint: false }],
    ['required string left blank', 's3://bucket/file.csv', [{ key: 'path', required: true, value: '  ' }], { missingRequiredCount: 1 }],
    ['required secret not set', 'https://x.io', [{ key: 'api_key', type: 'secret', required: true }], { missingRequiredCount: 1 }],
    ['blank key', 'https://x.io', [{ key: '  ', value: 'v' }], { blankKeyCount: 1 }],
    ['keys collide as env vars', 'https://x.io', [{ key: 'api-key' }, { key: 'API_KEY' }], { duplicateKeyCount: 1 }],
  ] as const)('is draft when: %s', async (_label, endpoint, params, expected) => {
    const row = await overviewFor(endpoint, [...params] as ParamInput[])
    expect(row.status).toBe('draft')
    expect(row).toMatchObject(expected)
  })

  it('excludes soft-deleted connectors', async () => {
    const id = await createConnector(db, user)
    await withActor(db, user, (tx) =>
      tx.update(connectors).set({ deletedAt: new Date(), deletedBy: user }).where(eq(connectors.id, id)),
    )
    expect(await db.select().from(connectorOverview).where(eq(connectorOverview.id, id))).toHaveLength(0)
  })

  it('derives .env names the way the ZIP builder will', async () => {
    const rows = await db.execute<{ n: string }>(
      sql`SELECT connector_env_var_name(k) AS n FROM unnest(ARRAY['api_key','base-url','  Timeout ms ','--']) k`,
    )
    expect(rows.map((r) => r.n)).toEqual(['API_KEY', 'BASE_URL', 'TIMEOUT_MS', ''])
  })
})

describe('connector_downloads', () => {
  it('records a download against an existing version of the same connector', async () => {
    const id = await createConnector(db, user)
    const [row] = await db.insert(connectorDownloads)
      .values({ connectorId: id, version: 1, userId: user, format: 'zip', sizeBytes: 5632 })
      .returning()
    expect(row.id).toBeGreaterThan(0)
  })

  it('rejects a version that does not exist, or that belongs to another connector', async () => {
    const a = await createConnector(db, user)
    const b = await createConnector(db, user)
    await withActor(db, user, (tx) => tx.update(connectors).set({ name: 'b v2' }).where(eq(connectors.id, b)))
    // b has v2, a doesn't → (a, 2) must be rejected
    await expectSqlState(
      db.insert(connectorDownloads).values({ connectorId: a, version: 2, userId: user, format: 'zip', sizeBytes: 1 }),
      '23503',
    )
  })

  it('is append-only', async () => {
    const id = await createConnector(db, user)
    await db.insert(connectorDownloads).values({ connectorId: id, version: 1, userId: user, format: 'json', sizeBytes: 10 })
    await expectSqlState(db.update(connectorDownloads).set({ sizeBytes: 0 }).where(eq(connectorDownloads.connectorId, id)), 'AB002')
    await expectSqlState(db.delete(connectorDownloads).where(eq(connectorDownloads.connectorId, id)), 'AB002')
  })
})

describe('activity_events', () => {
  it('accepts events with or without a version link and is append-only', async () => {
    const id = await createConnector(db, user)
    await db.insert(activityEvents).values([
      { connectorId: id, userId: user, action: 'Downloaded ZIP (version 1)', version: 1 },
      { connectorId: id, userId: user, action: 'Rotated secret "api_key"' },
    ])
    await expectSqlState(
      db.insert(activityEvents).values({ connectorId: id, userId: user, action: 'x', version: 42 }),
      '23503',
    )
    await expectSqlState(db.delete(activityEvents).where(eq(activityEvents.connectorId, id)), 'AB002')
  })
})

describe('constraints & indexes', () => {
  it('rejects a blank connector name', async () => {
    await expectSqlState(createConnector(db, user, { name: '   ' }), '23514')
  })

  it('rejects a reused import key (idempotent localStorage import)', async () => {
    const importKey = crypto.randomUUID()
    await createConnector(db, user, { importKey })
    await expectSqlState(createConnector(db, user, { importKey }), '23505')
  })

  it('cascades parameters only together with a purge (never by plain delete)', async () => {
    const id = await createConnector(db, user, {}, [{ key: 'a' }])
    await expectSqlState(db.delete(connectors).where(eq(connectors.id, id)), '23503')
    expect(await db.$count(connectorParameters, eq(connectorParameters.connectorId, id))).toBe(1)
  })

  it('listing search expression matches the trigram index expression', async () => {
    // Guards against the listing query and the index expression drifting
    // apart. Postgres's GIN cost estimate is pessimistic at test-sized tables
    // (measured at 20k rows: trigram bitmap scan 3.3 ms vs seq scan 13.4 ms),
    // so competing access paths are removed inside a transaction that is
    // always rolled back, leaving only "trigram index or nothing".
    let plan = ''
    await db
      .transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL enable_seqscan = off`)
        await tx.execute(sql`DROP INDEX connectors_live_updated_idx, connectors_live_type_updated_idx`)
        const rows = await tx.execute<{ 'QUERY PLAN': string }>(sql`
          EXPLAIN SELECT id FROM connectors
          WHERE deleted_at IS NULL
            AND (name || ' ' || description || ' ' || endpoint) ILIKE '%shopify%'`)
        plan = rows.map((r) => r['QUERY PLAN']).join('\n')
        tx.rollback()
      })
      .catch((err) => {
        if (!(err instanceof TransactionRollbackError)) throw err
      })
    expect(plan).toMatch(/Bitmap Index Scan on connectors_live_search_trgm_idx/)
  })
})
