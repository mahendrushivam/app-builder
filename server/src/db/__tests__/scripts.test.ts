import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { connectorScripts, connectors } from '../schema.js'
import { archiveVersionsOlderThan, restoreConnectorVersion, withActor, withSystemActor } from '../versioning.js'
import type { Database } from '../versioning.js'
import { connectTestDb, createConnector, createUser, expectSqlState, sql, versionsOf } from '../../test/db.js'

let db: Database
let close: () => Promise<void>
let user: number

beforeAll(async () => {
  const conn = connectTestDb()
  db = conn.db
  close = () => conn.client.end()
  user = await createUser(db, 'scripter')
})
afterAll(() => close())

const script = (connectorId: string, position: number, filename: string, content = 'print(1)\n') => ({
  connectorId,
  position,
  filename,
  language: (filename.endsWith('.py') ? 'python' : 'javascript') as 'python' | 'javascript',
  content,
})

describe('connector scripts are versioned configuration', () => {
  it('keeps the snapshot (and hash) unchanged for connectors without scripts', async () => {
    const id = await createConnector(db, user)
    const [snap] = await db.execute<{ s: Record<string, unknown> }>(sql`SELECT connector_config_snapshot(${id}::uuid) AS s`)
    expect(Object.keys(snap.s).sort()).toEqual(['connectorType', 'description', 'endpoint', 'name', 'parameters'])
    const [v1] = await versionsOf(db, id)
    expect(v1.scripts).toBeNull()
  })

  it('creates a version with changed_fields {scripts} when a script is added or edited', async () => {
    const id = await createConnector(db, user)
    await withActor(db, user, (tx) => tx.insert(connectorScripts).values(script(id, 0, 'fetch.py')))
    await withActor(db, user, (tx) =>
      tx.update(connectorScripts).set({ content: 'print(2)\n' }).where(eq(connectorScripts.connectorId, id)),
    )
    const versions = await versionsOf(db, id)
    expect(versions.map((v) => v.changedFields)).toEqual([[], ['scripts'], ['scripts']])
    expect(versions[2].scripts).toMatchObject([{ filename: 'fetch.py', language: 'python', content: 'print(2)\n' }])
  })

  it('restores scripts with the version, and removes scripts added later', async () => {
    const id = await createConnector(db, user)
    await withActor(db, user, (tx) => tx.insert(connectorScripts).values(script(id, 0, 'a.py', 'A')))
    await withActor(db, user, async (tx) => {
      await tx.update(connectorScripts).set({ content: 'A2' }).where(eq(connectorScripts.connectorId, id))
      await tx.insert(connectorScripts).values(script(id, 1, 'b.js', 'B'))
    })
    await withActor(db, user, (tx) => restoreConnectorVersion(tx, id, 2))
    const rows = await db.select().from(connectorScripts).where(eq(connectorScripts.connectorId, id))
    expect(rows.map((r) => [r.filename, r.content])).toEqual([['a.py', 'A']])
    const versions = await versionsOf(db, id)
    expect(versions[3]).toMatchObject({ changeKind: 'restore', restoredFromVersion: 2 })
    expect(versions[3].configHash).toBe(versions[1].configHash)
  })

  it('drops script content when a version is archived', async () => {
    const id = await createConnector(db, user)
    await withActor(db, user, (tx) => tx.insert(connectorScripts).values(script(id, 0, 'a.py')))
    await withActor(db, user, (tx) => tx.update(connectors).set({ name: 'v3' }).where(eq(connectors.id, id)))
    await new Promise((r) => setTimeout(r, 300))
    await withSystemActor(db, (tx) => archiveVersionsOlderThan(tx, '100 milliseconds'))
    const versions = await versionsOf(db, id)
    expect(versions[1]).toMatchObject({ scripts: null, archivedAt: expect.any(Date) })
    expect(versions[2].scripts).toHaveLength(1) // head keeps its content
  })

  it('allows reordering scripts within a transaction (deferrable position)', async () => {
    const id = await createConnector(db, user)
    await withActor(db, user, (tx) => tx.insert(connectorScripts).values([script(id, 0, 'a.py'), script(id, 1, 'b.py')]))
    await withActor(db, user, async (tx) => {
      await tx.update(connectorScripts).set({ position: 1 }).where(and(eq(connectorScripts.connectorId, id), eq(connectorScripts.filename, 'a.py')))
      await tx.update(connectorScripts).set({ position: 0 }).where(and(eq(connectorScripts.connectorId, id), eq(connectorScripts.filename, 'b.py')))
    })
    const [, , v3] = await versionsOf(db, id)
    expect(v3.scripts!.map((s) => s.filename)).toEqual(['b.py', 'a.py'])
  })
})

describe('script constraints', () => {
  it.each([
    ['path traversal', '../evil.py'],
    ['nested path', 'dir/evil.py'],
    ['wrong extension', 'notes.txt'],
    ['missing dot', 'evilpy'],
    ['hidden file', '.hidden.py'],
  ])('rejects a %s filename', async (_label, filename) => {
    const id = await createConnector(db, user)
    await expectSqlState(
      withActor(db, user, (tx) => tx.insert(connectorScripts).values({ ...script(id, 0, 'x.py'), filename })),
      '23514',
    )
  })

  it('requires the language to match the extension', async () => {
    const id = await createConnector(db, user)
    await expectSqlState(
      withActor(db, user, (tx) => tx.insert(connectorScripts).values({ ...script(id, 0, 'x.js'), language: 'python' })),
      '23514',
    )
  })

  it('limits script size to 64 KB', async () => {
    const id = await createConnector(db, user)
    await expectSqlState(
      withActor(db, user, (tx) => tx.insert(connectorScripts).values(script(id, 0, 'big.js', 'x'.repeat(64 * 1024 + 1)))),
      '23514',
    )
  })

  it('rejects duplicate file names, case-insensitively', async () => {
    const id = await createConnector(db, user)
    await expectSqlState(
      withActor(db, user, (tx) => tx.insert(connectorScripts).values([script(id, 0, 'Fetch.py'), script(id, 1, 'fetch.py')])),
      '23505',
    )
  })
})
