import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  activityEvents,
  connectorDownloads,
  connectors,
  connectorVersions,
  SYSTEM_USERNAME,
  users,
} from '../schema.js'
import {
  archiveExpiredVersions,
  archiveVersionsOlderThan,
  getSystemUserId,
  purgeConnector,
  versioningErrorCode,
  withActor,
  withSystemActor,
} from '../versioning.js'
import type { Database } from '../versioning.js'
import {
  DEFAULT_VERSION_RETENTION_DAYS,
  MAX_VERSION_RETENTION_DAYS,
  versionRetentionDays,
} from '../../config/retention.js'
import { connectTestDb, createConnector, createUser, expectSqlState, headOf, sql, versionsOf } from '../../test/db.js'

let db: Database
let close: () => Promise<void>
let creator: number
let other: number

beforeAll(async () => {
  const conn = connectTestDb()
  db = conn.db
  close = () => conn.client.end()
  creator = await createUser(db, 'creator')
  other = await createUser(db, 'other')
})

afterAll(() => close())

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Commits `count` successive renames ⇒ `count` new versions. */
async function bump(id: string, count: number, by = creator) {
  for (let i = 0; i < count; i++) {
    await withActor(db, by, (tx) =>
      tx.update(connectors).set({ name: `rename ${crypto.randomUUID()}` }).where(eq(connectors.id, id)),
    )
  }
}

const archiveAsSystem = (interval: string) => withSystemActor(db, (tx) => archiveVersionsOlderThan(tx, interval))
const active = (versions: { archivedAt: Date | null; version: number }[]) =>
  versions.filter((v) => !v.archivedAt).map((v) => v.version)

describe('system_default user', () => {
  it('is seeded by the migrations as a system account that cannot log in with any password', async () => {
    const [row] = await db.select().from(users).where(eq(users.username, SYSTEM_USERNAME))
    expect(row).toMatchObject({ username: 'system_default', isSystem: true, passwordHash: '!' })
    expect(await getSystemUserId(db)).toBe(row.id)
  })

  it('attributes versions to system_default when a maintenance script edits a connector', async () => {
    const id = await createConnector(db, creator)
    await withSystemActor(db, (tx) => tx.update(connectors).set({ endpoint: 'https://fixed.example.com' }).where(eq(connectors.id, id)))
    const [, v2] = await versionsOf(db, id)
    expect(v2.createdBy).toBe(await getSystemUserId(db))
  })
})

describe('version retention (archiving)', () => {
  it('archives versions older than the window, keeping each entry, and never the current version', async () => {
    const id = await createConnector(db, creator) // v1
    await bump(id, 2) // v2, v3
    await sleep(400)
    await bump(id, 1) // v4: inside the window

    expect(await archiveAsSystem('300 milliseconds')).toBeGreaterThanOrEqual(3)
    const versions = await versionsOf(db, id)
    // Entries stay (gap-free history); only v4 (head) keeps its content.
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3, 4])
    expect(active(versions)).toEqual([4])
    const v1 = versions[0]
    expect(v1).toMatchObject({
      name: null,
      description: null,
      connectorType: null,
      endpoint: null,
      parameters: null,
      archivedBy: await getSystemUserId(db),
      downloadCount: 0,
      changeKind: 'create',
      createdBy: creator,
    })
    expect(v1.configHash).toMatch(/^[0-9a-f]{64}$/) // the tombstone keeps its fingerprint
    expect((await headOf(db, id)).currentVersion).toBe(4)
  })

  it('freezes how many times each archived version was downloaded', async () => {
    const id = await createConnector(db, creator) // v1
    await db.insert(connectorDownloads).values([
      { connectorId: id, version: 1, userId: other, format: 'zip', sizeBytes: 100 },
      { connectorId: id, version: 1, userId: creator, format: 'zip', sizeBytes: 100 },
      { connectorId: id, version: 1, userId: other, format: 'json', sizeBytes: 10 },
    ])
    await bump(id, 1) // v2 = head (never downloaded)
    await sleep(300)
    await archiveAsSystem('100 milliseconds')

    const [v1, v2] = await versionsOf(db, id)
    expect(v1.downloadCount).toBe(3)
    expect(v2.archivedAt).toBeNull()
    expect(v2.downloadCount).toBeNull() // active versions count live from connector_downloads
    // The download rows themselves are untouched (metrics cover 30/90 days and all time).
    expect(await db.$count(connectorDownloads, eq(connectorDownloads.connectorId, id))).toBe(3)
  })

  it('keeps the old head version of a connector nobody has touched', async () => {
    const id = await createConnector(db, creator)
    await bump(id, 1) // v2 = head
    await sleep(300)
    await archiveAsSystem('100 milliseconds')
    expect(active(await versionsOf(db, id))).toEqual([2])
  })

  it('is idempotent: an archived version is never archived (or rewritten) again', async () => {
    const id = await createConnector(db, creator)
    await bump(id, 1)
    await sleep(300)
    await archiveAsSystem('100 milliseconds')
    const [before] = await versionsOf(db, id)
    await archiveAsSystem('100 milliseconds')
    const [after] = await versionsOf(db, id)
    expect(after.archivedAt).toEqual(before.archivedAt)
  })

  it('continues numbering after archiving; restore and download of an archived version are refused', async () => {
    const id = await createConnector(db, creator)
    await bump(id, 2) // head v3
    await sleep(300)
    await archiveAsSystem('100 milliseconds')
    await bump(id, 1)
    expect((await versionsOf(db, id)).map((v) => v.version)).toEqual([1, 2, 3, 4])
    await expectSqlState(
      withActor(db, creator, (tx) => tx.execute(sql`SELECT restore_connector_version(${id}::uuid, 1)`)),
      'AB007',
    )
    await expectSqlState(
      db.insert(connectorDownloads).values({ connectorId: id, version: 1, userId: other, format: 'zip', sizeBytes: 1 }),
      'AB007',
    )
    // Activity may still refer to an archived version; a missing one is still an FK violation.
    await db.insert(activityEvents).values({ connectorId: id, userId: other, action: 'Viewed v1', version: 1 })
    await expectSqlState(
      db.insert(activityEvents).values({ connectorId: id, userId: other, action: 'x', version: 99 }),
      '23503',
    )
  })

  it('can only be run by a system user', async () => {
    await expectSqlState(withActor(db, creator, (tx) => archiveVersionsOlderThan(tx, '7 days')), 'AB006')
    const err = await withActor(db, creator, (tx) => archiveVersionsOlderThan(tx, '7 days')).catch((e) => e)
    expect(versioningErrorCode(err)).toBe('system_actor_required')
    await expectSqlState(db.transaction((tx) => archiveVersionsOlderThan(tx, '7 days')), 'AB006')
  })

  it('enforces the window in the database too: > 0 and at most 14 days', async () => {
    await expectSqlState(archiveAsSystem('0 days'), '22023')
    await expectSqlState(archiveAsSystem('15 days'), '22023')
    expect(await archiveAsSystem('14 days')).toBeGreaterThanOrEqual(0)
    await expect(archiveExpiredVersions(db, 0)).rejects.toThrow(RangeError)
    await expect(archiveExpiredVersions(db, 15)).rejects.toThrow(RangeError)
  })

  it('runs on only one instance at a time (advisory lock)', async () => {
    const id = await createConnector(db, creator)
    await bump(id, 1)
    await sleep(300)
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    let locked!: () => void
    const isLocked = new Promise<void>((r) => (locked = r))
    const holder = db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('archive_connector_versions'))`)
      locked()
      await held
    })
    await isLocked
    expect(await archiveAsSystem('100 milliseconds')).toBe(0) // skipped
    release()
    await holder
    expect(await archiveAsSystem('100 milliseconds')).toBeGreaterThanOrEqual(1) // now runs
  })

  it('archive mode cannot touch the head version, rewrite history, or delete anything', async () => {
    const id = await createConnector(db, creator)
    const inArchiveMode = (fn: (tx: Parameters<Parameters<Database['transaction']>[0]>[0]) => Promise<unknown>) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.allow_version_archive', 'on', true)`)
        await fn(tx)
      })
    // head
    await expectSqlState(
      inArchiveMode((tx) =>
        tx.execute(sql`UPDATE connector_versions SET archived_at = now(), archived_by = created_by, download_count = 0,
          name = NULL, description = NULL, connector_type = NULL, endpoint = NULL, parameters = NULL
          WHERE connector_id = ${id}`),
      ),
      'AB002',
    )
    await bump(id, 1)
    // rewriting history while "archiving" v1
    await expectSqlState(
      inArchiveMode((tx) =>
        tx.execute(sql`UPDATE connector_versions SET archived_at = now(), archived_by = created_by, download_count = 0,
          name = NULL, description = NULL, connector_type = NULL, endpoint = NULL, parameters = NULL,
          change_note = 'rewritten' WHERE connector_id = ${id} AND version = 1`),
      ),
      'AB002',
    )
    // deletes are never allowed outside purge
    await expectSqlState(
      inArchiveMode((tx) => tx.delete(connectorVersions).where(eq(connectorVersions.connectorId, id))),
      'AB002',
    )
  })
})

describe('purge: creator or system user', () => {
  it('lets the creator purge the connector and all of its history', async () => {
    const id = await createConnector(db, creator)
    await db.insert(connectorDownloads).values({ connectorId: id, version: 1, userId: other, format: 'zip', sizeBytes: 1 })
    await withActor(db, creator, (tx) => purgeConnector(tx, id))
    expect(await headOf(db, id)).toBeUndefined()
    expect(await versionsOf(db, id)).toHaveLength(0)
  })

  it('lets system_default purge (e.g. when the creator has left)', async () => {
    const id = await createConnector(db, creator)
    await bump(id, 1)
    await withSystemActor(db, (tx) => purgeConnector(tx, id))
    expect(await headOf(db, id)).toBeUndefined()
    expect(await versionsOf(db, id)).toHaveLength(0)
  })

  it('refuses a purge by another user', async () => {
    const id = await createConnector(db, creator)
    await expectSqlState(withActor(db, other, (tx) => purgeConnector(tx, id)), 'AB005')
    expect(await versionsOf(db, id)).toHaveLength(1)
  })

  it('refuses a purge without an actor, and of an unknown connector', async () => {
    const id = await createConnector(db, creator)
    await expectSqlState(db.transaction((tx) => purgeConnector(tx, id)), 'AB001')
    await expectSqlState(withActor(db, creator, (tx) => purgeConnector(tx, crypto.randomUUID())), 'AB004')
  })

  it('maps AB005 to the not_creator API code', async () => {
    const id = await createConnector(db, creator)
    const err = await withActor(db, other, (tx) => purgeConnector(tx, id)).catch((e) => e)
    expect(versioningErrorCode(err)).toBe('not_creator')
  })
})

describe('VERSION_RETENTION_DAYS', () => {
  it('defaults to the recommended 7 days, with a maximum of 14', () => {
    expect(DEFAULT_VERSION_RETENTION_DAYS).toBe(7)
    expect(MAX_VERSION_RETENTION_DAYS).toBe(14)
    expect(versionRetentionDays({})).toBe(7)
    expect(versionRetentionDays({ VERSION_RETENTION_DAYS: '  ' })).toBe(7)
  })

  it.each(['1', '3', '14'])('accepts %s', (value) => {
    expect(versionRetentionDays({ VERSION_RETENTION_DAYS: value })).toBe(Number(value))
  })

  it.each(['0', '-1', '2.5', 'seven', '15', '30'])('fails fast on "%s"', (value) => {
    expect(() => versionRetentionDays({ VERSION_RETENTION_DAYS: value })).toThrow(/from 1 to 14/)
  })
})
