import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { connectorParameters, connectors, connectorVersions } from '../schema.js'
import {
  lockConnectorForEdit,
  purgeConnector,
  restoreConnectorVersion,
  VersionConflictError,
  versioningErrorCode,
  withActor,
} from '../versioning.js'
import {
  connectTestDb,
  createConnector,
  createUser,
  expectSqlState,
  headOf,
  paramRows,
  sql,
  versionsOf,
} from '../../test/db.js'
import type { Database } from '../versioning.js'

let db: Database
let close: () => Promise<void>
let shivam: number
let priya: number

beforeAll(async () => {
  const conn = connectTestDb()
  db = conn.db
  close = () => conn.client.end()
  shivam = await createUser(db, 'shivam')
  priya = await createUser(db, 'priya')
})

afterAll(() => close())

describe('version capture', () => {
  it('creates exactly one version (v1, kind create) for a connector created with parameters', async () => {
    const id = await createConnector(db, shivam, {}, [
      { key: 'base_url', required: true, value: 'https://api.shop.com' },
      { key: 'api_key', type: 'secret', required: true },
      { key: 'timeout_ms', type: 'number', value: '30000' },
    ])

    const versions = await versionsOf(db, id)
    expect(versions).toHaveLength(1)
    expect(versions[0]).toMatchObject({
      version: 1,
      parentVersion: null,
      changeKind: 'create',
      createdBy: shivam,
      name: 'Shopify Orders',
      connectorType: 'rest_api',
      changedFields: [],
    })
    expect(versions[0].parameters!.map((p) => p.key)).toEqual(['base_url', 'api_key', 'timeout_ms'])
    expect(versions[0].configHash).toMatch(/^[0-9a-f]{64}$/)

    const head = await headOf(db, id)
    expect(head.currentVersion).toBe(1)
    expect(head.updatedBy).toBe(shivam)
  })

  it('collapses a multi-table edit in one transaction into a single version with changed_fields', async () => {
    const id = await createConnector(db, shivam, {}, [{ key: 'base_url', value: 'a' }])

    await withActor(db, priya, async (tx) => {
      await tx.update(connectors).set({ name: 'Shopify Orders EU' }).where(eq(connectors.id, id))
      await tx.update(connectors).set({ endpoint: 'https://eu.shop.com' }).where(eq(connectors.id, id))
      await tx.insert(connectorParameters).values(paramRows(id, [{ key: 'region', value: 'eu' }], 1))
    })

    const versions = await versionsOf(db, id)
    expect(versions.map((v) => v.version)).toEqual([1, 2])
    expect(versions[1]).toMatchObject({
      parentVersion: 1,
      changeKind: 'update',
      createdBy: priya,
      name: 'Shopify Orders EU',
      endpoint: 'https://eu.shop.com',
    })
    expect(versions[1].changedFields).toEqual(['name', 'endpoint', 'parameters'])
    expect((await headOf(db, id)).updatedBy).toBe(priya)
  })

  it('does not create a version for a no-op save', async () => {
    const id = await createConnector(db, shivam)
    await withActor(db, priya, (tx) =>
      tx.update(connectors).set({ name: 'Shopify Orders' }).where(eq(connectors.id, id)),
    )
    expect(await versionsOf(db, id)).toHaveLength(1)
    expect((await headOf(db, id)).updatedBy).toBe(shivam)
  })

  it('versions a parameter reorder (positions swapped with plain UPDATEs)', async () => {
    const id = await createConnector(db, shivam, {}, [{ key: 'a' }, { key: 'b' }])
    await withActor(db, shivam, async (tx) => {
      // Temporarily duplicate positions: only valid because the unique
      // (connector_id, position) constraint is DEFERRABLE.
      await tx.update(connectorParameters).set({ position: 1 })
        .where(and(eq(connectorParameters.connectorId, id), eq(connectorParameters.key, 'a')))
      await tx.update(connectorParameters).set({ position: 0 })
        .where(and(eq(connectorParameters.connectorId, id), eq(connectorParameters.key, 'b')))
    })
    const [, v2] = await versionsOf(db, id)
    expect(v2.changedFields).toEqual(['parameters'])
    expect(v2.parameters!.map((p) => p.key)).toEqual(['b', 'a'])
  })

  it('rejects duplicate parameter positions at commit', async () => {
    const id = await createConnector(db, shivam, {}, [{ key: 'a' }])
    await expectSqlState(
      withActor(db, shivam, (tx) => tx.insert(connectorParameters).values(paramRows(id, [{ key: 'b' }], 0))),
      '23505',
    )
  })

  it('records the change note and import kind from the transaction settings', async () => {
    const id = await withActor(
      db,
      shivam,
      async (tx) => {
        const [c] = await tx.insert(connectors).values({
          name: 'Legacy app', connectorType: 'custom', createdBy: shivam, updatedBy: shivam, importKey: crypto.randomUUID(),
        }).returning()
        return c.id
      },
      { changeKind: 'import', changeNote: 'Imported from browser storage' },
    )
    const [v1] = await versionsOf(db, id)
    expect(v1.changeKind).toBe('import')
    expect(v1.changeNote).toBe('Imported from browser storage')
  })

  it('refuses to commit a config change without an actor, and persists nothing', async () => {
    const name = `Ghost ${crypto.randomUUID()}`
    await expectSqlState(
      db.transaction((tx) =>
        tx.insert(connectors).values({ name, connectorType: 'custom', createdBy: shivam, updatedBy: shivam }),
      ),
      'AB001',
    )
    expect(await db.$count(connectors, eq(connectors.name, name))).toBe(0)
  })

  it('does not create a version on soft delete', async () => {
    const id = await createConnector(db, shivam)
    await withActor(db, priya, (tx) =>
      tx.update(connectors).set({ deletedAt: new Date(), deletedBy: priya }).where(eq(connectors.id, id)),
    )
    expect(await versionsOf(db, id)).toHaveLength(1)
  })
})

describe('secrets are never versioned', () => {
  it('stores hasValue but never the ciphertext, and rotation does not create a version', async () => {
    const id = await createConnector(db, shivam, {}, [{ key: 'api_key', type: 'secret', required: true }])
    const setSecret = (ciphertext: string) =>
      withActor(db, shivam, (tx) =>
        tx.update(connectorParameters).set({ secretCiphertext: ciphertext }).where(eq(connectorParameters.connectorId, id)),
      )

    await setSecret('CIPHERTEXT-ONE') // empty → set: readiness changes ⇒ new version
    await setSecret('CIPHERTEXT-TWO') // rotation: same config ⇒ no version

    const versions = await versionsOf(db, id)
    expect(versions.map((v) => v.parameters![0].hasValue)).toEqual([false, true])
    expect(versions[1].parameters![0].value).toBeNull()
    expect(JSON.stringify(versions)).not.toMatch(/CIPHERTEXT/)
  })

  it('rejects a plaintext value on a secret parameter', async () => {
    const id = await createConnector(db, shivam)
    await expectSqlState(
      withActor(db, shivam, (tx) =>
        tx.insert(connectorParameters).values({ connectorId: id, position: 0, key: 'k', type: 'secret', value: 'plaintext!' }),
      ),
      '23514',
    )
  })
})

describe('history is append-only', () => {
  it('blocks UPDATE, DELETE and TRUNCATE on connector_versions', async () => {
    const id = await createConnector(db, shivam)
    await expectSqlState(db.update(connectorVersions).set({ name: 'rewritten' }).where(eq(connectorVersions.connectorId, id)), 'AB002')
    await expectSqlState(db.delete(connectorVersions).where(eq(connectorVersions.connectorId, id)), 'AB002')
    await expectSqlState(db.execute(sql`TRUNCATE connector_versions CASCADE`), 'AB002')
  })

  it('blocks hard-deleting a connector that has history', async () => {
    const id = await createConnector(db, shivam)
    await expectSqlState(db.delete(connectors).where(eq(connectors.id, id)), '23503')
  })

  it('purge_connector() is the only way to remove a connector and its history', async () => {
    const id = await createConnector(db, shivam, {}, [{ key: 'a' }])
    await withActor(db, shivam, (tx) => tx.update(connectors).set({ name: 'v2' }).where(eq(connectors.id, id)))
    await withActor(db, shivam, (tx) => purgeConnector(tx, id))
    expect(await versionsOf(db, id)).toHaveLength(0)
    expect(await headOf(db, id)).toBeUndefined()
    // and the guard is back on afterwards
    const other = await createConnector(db, shivam)
    await expectSqlState(db.delete(connectorVersions).where(eq(connectorVersions.connectorId, other)), 'AB002')
  })

  it('maps custom SQLSTATEs to API error codes', async () => {
    const id = await createConnector(db, shivam)
    const err = await db.delete(connectorVersions).where(eq(connectorVersions.connectorId, id)).catch((e) => e)
    expect(versioningErrorCode(err)).toBe('history_immutable')
  })
})

describe('restore', () => {
  it('restores an old version as a NEW version with identical content, keeping current secrets', async () => {
    const id = await createConnector(db, shivam, {}, [
      { key: 'base_url', value: 'https://v1.example.com' },
      { key: 'api_key', type: 'secret', secretCiphertext: 'SECRET-CURRENT' },
    ])
    await withActor(db, priya, async (tx) => {
      await tx.update(connectors).set({ name: 'Renamed', endpoint: 'https://v2.example.com' }).where(eq(connectors.id, id))
      await tx.delete(connectorParameters).where(and(eq(connectorParameters.connectorId, id), eq(connectorParameters.key, 'base_url')))
      await tx.update(connectorParameters).set({ position: 0 }).where(eq(connectorParameters.connectorId, id))
    })

    await withActor(db, shivam, (tx) => restoreConnectorVersion(tx, id, 1), { changeNote: 'Roll back rename' })

    const versions = await versionsOf(db, id)
    expect(versions.map((v) => [v.version, v.changeKind, v.restoredFromVersion])).toEqual([
      [1, 'create', null],
      [2, 'update', null],
      [3, 'restore', 1],
    ])
    expect(versions[2].configHash).toBe(versions[0].configHash)
    expect(versions[2]).toMatchObject({ name: 'Shopify Orders', createdBy: shivam, changeNote: 'Roll back rename' })

    const params = await db.select().from(connectorParameters)
      .where(eq(connectorParameters.connectorId, id)).orderBy(connectorParameters.position)
    expect(params.map((p) => p.key)).toEqual(['base_url', 'api_key'])
    expect(params[1].secretCiphertext).toBe('SECRET-CURRENT')
    expect((await headOf(db, id)).currentVersion).toBe(3)
  })

  it('raises AB003 for an unknown version and AB004 for a deleted connector', async () => {
    const id = await createConnector(db, shivam)
    await expectSqlState(withActor(db, shivam, (tx) => restoreConnectorVersion(tx, id, 99)), 'AB003')
    await withActor(db, shivam, (tx) =>
      tx.update(connectors).set({ deletedAt: new Date(), deletedBy: shivam }).where(eq(connectors.id, id)),
    )
    await expectSqlState(withActor(db, shivam, (tx) => restoreConnectorVersion(tx, id, 1)), 'AB004')
  })
})

describe('concurrency', () => {
  it('serializes concurrent editors into gap-free versions without losing either change', async () => {
    const id = await createConnector(db, shivam)
    let releaseA!: () => void
    const aHolding = new Promise<void>((r) => (releaseA = r))
    let aUpdated!: () => void
    const aDidUpdate = new Promise<void>((r) => (aUpdated = r))

    const txA = withActor(db, shivam, async (tx) => {
      await tx.update(connectors).set({ name: 'Edited by A' }).where(eq(connectors.id, id))
      aUpdated()
      await aHolding // keep A open while B commits
    })
    await aDidUpdate
    const txB = withActor(db, priya, (tx) =>
      tx.insert(connectorParameters).values(paramRows(id, [{ key: 'from_b', value: '1' }])),
    )
    setTimeout(releaseA, 300)
    await Promise.all([txA, txB])

    const versions = await versionsOf(db, id)
    expect(versions.map((v) => v.version)).toEqual([1, 2, 3])
    const last = versions[2]
    expect(last.name).toBe('Edited by A')
    expect(last.parameters!.map((p) => p.key)).toEqual(['from_b'])
    expect(new Set([versions[1].createdBy, versions[2].createdBy])).toEqual(new Set([shivam, priya]))
  })

  it('lockConnectorForEdit rejects a stale expected version (optimistic concurrency)', async () => {
    const id = await createConnector(db, shivam)
    await withActor(db, priya, async (tx) => {
      await lockConnectorForEdit(tx, id, 1)
      await tx.update(connectors).set({ name: 'priya was here' }).where(eq(connectors.id, id))
    })
    const err = await withActor(db, shivam, async (tx) => {
      await lockConnectorForEdit(tx, id, 1) // shivam still has v1 loaded
      await tx.update(connectors).set({ name: 'overwrite' }).where(eq(connectors.id, id))
    }).catch((e) => e)
    expect(err).toBeInstanceOf(VersionConflictError)
    expect(err).toMatchObject({ expectedVersion: 1, currentVersion: 2 })
    expect((await headOf(db, id)).name).toBe('priya was here')
  })
})
