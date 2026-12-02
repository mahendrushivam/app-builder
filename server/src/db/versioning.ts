import { and, eq, sql } from 'drizzle-orm'
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import * as schema from './schema.js'
import { connectors, SYSTEM_USERNAME, users } from './schema.js'
import { MAX_VERSION_RETENTION_DAYS } from '../config/retention.js'

// App-side contract for the DB-level versioning in drizzle/0002.
//
// Every write to connectors / connector_parameters MUST go through
// withActor(): the versioning trigger refuses to commit a config change
// without an author (SQLSTATE AB001).

export type Database = PostgresJsDatabase<typeof schema>
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export interface ActorOptions {
  /** Stored on the version this transaction creates (connector_versions.change_note). */
  changeNote?: string
  /** 'import' marks the first version of newly created connectors as kind 'import'. */
  changeKind?: 'import'
}

/**
 * Runs `fn` in a transaction attributed to `userId`. The transaction commits
 * at most one new version per connector it changed.
 */
export function withActor<T>(
  db: Database,
  userId: number,
  fn: (tx: Tx) => Promise<T>,
  options: ActorOptions = {},
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT set_config('app.user_id', ${String(userId)}, true),
             set_config('app.change_note', ${options.changeNote ?? ''}, true),
             set_config('app.change_kind', ${options.changeKind ?? ''}, true)
    `)
    return fn(tx)
  })
}

let systemUserId: number | undefined

/** id of the seeded system_default user (cached). */
export async function getSystemUserId(db: Database): Promise<number> {
  if (systemUserId !== undefined) return systemUserId
  const [row] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.username, SYSTEM_USERNAME), eq(users.isSystem, true)))
  if (!row) throw new Error(`System user "${SYSTEM_USERNAME}" is missing. Run npm run db:migrate.`)
  systemUserId = row.id
  return row.id
}

/** withActor() as system_default, for maintenance jobs and scripts. */
export async function withSystemActor<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  options: ActorOptions = {},
): Promise<T> {
  return withActor(db, await getSystemUserId(db), fn, options)
}

export class ConnectorNotFoundError extends Error {
  readonly code = 'not_found'
  constructor(readonly connectorId: string) {
    super(`Connector ${connectorId} not found`)
  }
}

export class VersionConflictError extends Error {
  readonly code = 'conflict'
  constructor(
    readonly connectorId: string,
    readonly expectedVersion: number,
    readonly currentVersion: number,
  ) {
    super(
      `Connector ${connectorId} is at version ${currentVersion}, expected ${expectedVersion}`,
    )
  }
}

/**
 * Optimistic concurrency: locks the connector row for the rest of the
 * transaction and checks that nobody committed a newer version since the
 * client loaded `expectedVersion`. Call this first in every edit.
 */
export async function lockConnectorForEdit(
  tx: Tx,
  connectorId: string,
  expectedVersion: number,
): Promise<void> {
  const [row] = await tx
    .select({ currentVersion: connectors.currentVersion, deletedAt: connectors.deletedAt })
    .from(connectors)
    .where(eq(connectors.id, connectorId))
    // NO KEY UPDATE: same lock the versioning trigger takes; doesn't block FK checks.
    .for('no key update')
  if (!row || row.deletedAt) throw new ConnectorNotFoundError(connectorId)
  if (row.currentVersion !== expectedVersion) {
    throw new VersionConflictError(connectorId, expectedVersion, row.currentVersion)
  }
}

/** Restores `version`'s config as a NEW version (kind 'restore'). */
export async function restoreConnectorVersion(
  tx: Tx,
  connectorId: string,
  version: number,
): Promise<void> {
  await tx.execute(sql`SELECT restore_connector_version(${connectorId}::uuid, ${version}::integer)`)
}

/**
 * Permanently deletes a connector and all of its history. Allowed for the
 * connector's creator (withActor(db, creatorId, …)) or a system user
 * (withSystemActor); anyone else gets AB005 (`not_creator`).
 */
export async function purgeConnector(tx: Tx, connectorId: string): Promise<void> {
  await tx.execute(sql`SELECT purge_connector(${connectorId}::uuid)`)
}

/**
 * Retention: ARCHIVES versions older than `retentionDays` (content dropped,
 * entry + frozen download count kept), never the head version. Returns the
 * number archived (0 if another instance is already running). Runs as
 * system_default.
 */
export async function archiveExpiredVersions(db: Database, retentionDays: number): Promise<number> {
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > MAX_VERSION_RETENTION_DAYS) {
    throw new RangeError(
      `retentionDays must be a whole number from 1 to ${MAX_VERSION_RETENTION_DAYS}, got ${retentionDays}`,
    )
  }
  return withSystemActor(db, (tx) => archiveVersionsOlderThan(tx, `${retentionDays} days`))
}

/** Low-level form taking any Postgres interval ≤ 14 days (e.g. '7 days', '500 milliseconds'). */
export async function archiveVersionsOlderThan(tx: Tx, interval: string): Promise<number> {
  const [row] = await tx.execute<{ archived: number }>(
    sql`SELECT archive_connector_versions(${interval}::interval) AS archived`,
  )
  return Number(row.archived)
}

export type VersioningErrorCode =
  | 'actor_missing'
  | 'history_immutable'
  | 'version_not_found'
  | 'connector_deleted'
  | 'not_creator'
  | 'system_actor_required'
  | 'version_archived'

const SQLSTATE_TO_CODE: Record<string, VersioningErrorCode> = {
  AB001: 'actor_missing',
  AB002: 'history_immutable',
  AB003: 'version_not_found',
  AB004: 'connector_deleted',
  AB005: 'not_creator',
  AB006: 'system_actor_required',
  AB007: 'version_archived',
}

/** Maps the custom SQLSTATEs raised in 0002 to API error codes (null if unrelated). */
export function versioningErrorCode(err: unknown): VersioningErrorCode | null {
  // drizzle wraps driver errors in DrizzleQueryError with the original in `cause`.
  for (let e: unknown = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && code in SQLSTATE_TO_CODE) return SQLSTATE_TO_CODE[code]
  }
  return null
}
