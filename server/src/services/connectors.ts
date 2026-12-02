import { randomUUID } from 'node:crypto'
import { and, asc, count, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import {
  activityEvents,
  connectorOverview as ov,
  connectorParameters,
  connectorScripts,
  connectors,
  connectorVersions as cv,
  users,
} from '../db/schema.js'
import type { ConnectorTypeSlug, ParameterType, ScriptLanguage, VersionChangeKind } from '../db/schema.js'
import {
  lockConnectorForEdit,
  purgeConnector,
  restoreConnectorVersion,
  withActor,
} from '../db/versioning.js'
import type { Database, Tx } from '../db/versioning.js'
import { encryptSecret } from '../lib/secrets.js'
import { PARAMETER_PRESETS, toConnectorTypeSlug } from '../lib/connectorTypes.js'
import { describeVersion } from '../lib/activityText.js'
import { HttpError, notFound } from '../http/errors.js'
import { downloadTrends, resolveTimeZone, windowStart } from './metrics.js'
import type {
  CreateConnectorBody,
  ImportConnectorsBody,
  ListConnectorsQuery,
  ParameterInput,
  SaveConnectorBody,
  ScriptInput,
} from '../schemas/connectors.js'

export interface ServiceDeps {
  db: Database
  secretsKey: Buffer
}

// ── Response shapes ─────────────────────────────────────────────────────────

export interface UserRef {
  id: number
  username: string
}

export interface ParameterView {
  id: string
  key: string
  type: ParameterType
  required: boolean
  /** Always null for secrets: they're write-only. */
  value: string | null
  hasValue: boolean
}

export interface ScriptView {
  id: string
  filename: string
  language: ScriptLanguage
  content: string
}

export interface ConnectorSummary {
  id: string
  name: string
  description: string
  connectorType: ConnectorTypeSlug
  endpoint: string
  status: 'ready' | 'draft'
  readiness: {
    hasValidEndpoint: boolean
    missingRequiredCount: number
    blankKeyCount: number
    duplicateKeyCount: number
  }
  parameterCount: number
  scriptCount: number
  /** Downloads in the last 30 calendar days (viewer's time zone; UTC if unspecified). */
  downloads30d: number
  /** Optimistic-concurrency token: send it back as expectedVersion when saving. */
  currentVersion: number
  createdBy: UserRef
  updatedBy: UserRef
  createdAt: Date
  updatedAt: Date
}

export interface ConnectorDetail extends ConnectorSummary {
  parameters: ParameterView[]
  scripts: ScriptView[]
}

// ── Shared query pieces ─────────────────────────────────────────────────────

const creator = alias(users, 'creator')
const updater = alias(users, 'updater')

const downloads30dExpr = (tz: string) =>
  sql<number>`(SELECT count(*)::int FROM connector_downloads d
    WHERE d.connector_id = ${ov.id} AND d.created_at >= ${windowStart(tz, 30)})`

const summaryFields = (tz: string) => ({
  id: ov.id,
  name: ov.name,
  description: ov.description,
  connectorType: ov.connectorType,
  endpoint: ov.endpoint,
  status: ov.status,
  hasValidEndpoint: ov.hasValidEndpoint,
  missingRequiredCount: ov.missingRequiredCount,
  blankKeyCount: ov.blankKeyCount,
  duplicateKeyCount: ov.duplicateKeyCount,
  parameterCount: ov.parameterCount,
  scriptCount: ov.scriptCount,
  currentVersion: ov.currentVersion,
  createdById: ov.createdBy,
  createdByName: creator.username,
  updatedById: ov.updatedBy,
  updatedByName: updater.username,
  createdAt: ov.createdAt,
  updatedAt: ov.updatedAt,
  downloads30d: downloads30dExpr(tz),
})

function toSummary(r: SummaryRow): ConnectorSummary {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    connectorType: r.connectorType,
    endpoint: r.endpoint,
    status: r.status,
    readiness: {
      hasValidEndpoint: r.hasValidEndpoint,
      missingRequiredCount: r.missingRequiredCount,
      blankKeyCount: r.blankKeyCount,
      duplicateKeyCount: r.duplicateKeyCount,
    },
    parameterCount: r.parameterCount,
    scriptCount: r.scriptCount,
    downloads30d: r.downloads30d,
    currentVersion: r.currentVersion,
    createdBy: { id: r.createdById, username: r.createdByName },
    updatedBy: { id: r.updatedById, username: r.updatedByName },
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }
}

function selectSummaries(db: Database | Tx, tz = 'UTC') {
  return db
    .select(summaryFields(tz))
    .from(ov)
    .innerJoin(creator, eq(creator.id, ov.createdBy))
    .innerJoin(updater, eq(updater.id, ov.updatedBy))
}

type SummaryRow = Awaited<ReturnType<typeof selectSummaries>>[number]

function toParameterView(p: typeof connectorParameters.$inferSelect): ParameterView {
  const secret = p.type === 'secret'
  return {
    id: p.id,
    key: p.key,
    type: p.type,
    required: p.required,
    value: secret ? null : (p.value ?? ''),
    hasValue: secret ? p.secretCiphertext !== null : (p.value ?? '').trim() !== '',
  }
}

/** Escapes LIKE wildcards so a search for "50%" matches literally. */
function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
}

// Must match the trigram index expression in drizzle/0002 exactly.
const searchDocument = sql`(${ov.name} || ' ' || ${ov.description} || ' ' || ${ov.endpoint})`

const SORTS = (tz: string): Record<ListConnectorsQuery['sort'], SQL[]> => ({
  downloads_desc: [desc(downloads30dExpr(tz)), desc(ov.updatedAt), desc(ov.id)],
  updated_desc: [desc(ov.updatedAt), desc(ov.id)],
  updated_asc: [asc(ov.updatedAt), asc(ov.id)],
  name_asc: [asc(sql`lower(${ov.name})`), asc(ov.id)],
  name_desc: [desc(sql`lower(${ov.name})`), desc(ov.id)],
  created_desc: [desc(ov.createdAt), desc(ov.id)],
})

// ── Listing ─────────────────────────────────────────────────────────────────

export async function listConnectors({ db }: ServiceDeps, q: ListConnectorsQuery) {
  const tz = await resolveTimeZone(db, q.tz)
  const search = q.search ? sql`${searchDocument} ILIKE ${likePattern(q.search)}` : undefined
  const byType = q.type ? eq(ov.connectorType, q.type) : undefined
  const byStatus = q.status ? eq(ov.status, q.status) : undefined
  const where = and(search, byType, byStatus)

  const [rows, [{ total }], typeCounts, statusCounts] = await Promise.all([
    selectSummaries(db, tz)
      .where(where)
      .orderBy(...SORTS(tz)[q.sort])
      .limit(q.pageSize)
      .offset((q.page - 1) * q.pageSize),
    db.select({ total: count() }).from(ov).where(where),
    // Chip counts: each facet ignores its own filter, honours the others.
    db.select({ key: ov.connectorType, n: count() }).from(ov).where(and(search, byStatus)).groupBy(ov.connectorType),
    db.select({ key: ov.status, n: count() }).from(ov).where(and(search, byType)).groupBy(ov.status),
  ])

  const trends = await downloadTrends(db, rows.map((r) => r.id), tz)
  return {
    items: rows.map((r) => ({ ...toSummary(r), downloadsTrend: trends.get(r.id) ?? [] })),
    total,
    page: q.page,
    pageSize: q.pageSize,
    counts: {
      byType: Object.fromEntries(typeCounts.map((r) => [r.key, r.n])),
      byStatus: { ready: 0, draft: 0, ...Object.fromEntries(statusCounts.map((r) => [r.key, r.n])) },
    },
  }
}

// ── Single connector ────────────────────────────────────────────────────────

export async function getConnector({ db }: ServiceDeps, id: string): Promise<ConnectorDetail> {
  const [row] = await selectSummaries(db).where(eq(ov.id, id))
  if (!row) throw notFound()
  const [params, scripts] = await Promise.all([
    db.select().from(connectorParameters).where(eq(connectorParameters.connectorId, id)).orderBy(connectorParameters.position),
    db.select().from(connectorScripts).where(eq(connectorScripts.connectorId, id)).orderBy(connectorScripts.position),
  ])
  return {
    ...toSummary(row),
    parameters: params.map(toParameterView),
    scripts: scripts.map(({ id: scriptId, filename, language, content }) => ({ id: scriptId, filename, language, content })),
  }
}

/** Script rows for a save: ids are kept only if they already belong to this connector. */
function buildScriptRows(
  connectorId: string,
  inputs: ScriptInput[],
  existing: { id: string }[],
) {
  const owned = new Set(existing.map((s) => s.id))
  return inputs.map((input, position) => ({
    id: input.id && owned.has(input.id) ? input.id : randomUUID(),
    connectorId,
    position,
    filename: input.filename,
    language: input.language,
    content: input.content,
  }))
}

async function ensureLive(db: Database, id: string) {
  const [row] = await db
    .select({ id: connectors.id })
    .from(connectors)
    .where(and(eq(connectors.id, id), isNull(connectors.deletedAt)))
  if (!row) throw notFound()
}

/**
 * Turns request parameters into rows. Secret handling (write-only):
 * value undefined → keep the stored ciphertext (matched by id);
 * null / '' → clear; otherwise encrypt. Returns keys whose existing secret
 * was replaced ("rotated"), which is recorded as an activity event since
 * rotations don't create versions (review decision 5).
 */
function buildParameterRows(
  connectorId: string,
  inputs: ParameterInput[],
  existing: (typeof connectorParameters.$inferSelect)[],
  secretsKey: Buffer,
) {
  const existingById = new Map(existing.map((p) => [p.id, p]))
  const rotated: string[] = []
  const rows = inputs.map((input, position) => {
    const previous = input.id ? existingById.get(input.id) : undefined
    const base = {
      id: previous?.id ?? randomUUID(),
      connectorId,
      position,
      key: input.key,
      type: input.type,
      required: input.required,
    }
    if (input.type !== 'secret') {
      return { ...base, value: input.value ?? '', secretCiphertext: null }
    }
    let secretCiphertext: string | null
    if (input.value === undefined) {
      secretCiphertext = previous?.secretCiphertext ?? null
    } else if (input.value === null || input.value === '') {
      secretCiphertext = null
    } else {
      secretCiphertext = encryptSecret(input.value, secretsKey, connectorId)
      if (previous?.secretCiphertext) rotated.push(input.key || '(unnamed)')
    }
    return { ...base, value: null, secretCiphertext }
  })
  return { rows, rotated }
}

function withPreset(type: ConnectorTypeSlug, params: ParameterInput[]): ParameterInput[] {
  const present = new Set(params.map((p) => p.key.trim().toLowerCase()))
  const missing = PARAMETER_PRESETS[type]
    .filter((f) => !present.has(f.key))
    .map((f) => ({ key: f.key, type: f.type, required: f.required }))
  return [...params, ...missing]
}

export async function createConnector(
  deps: ServiceDeps,
  user: UserRef,
  body: CreateConnectorBody,
): Promise<ConnectorDetail> {
  const id = randomUUID()
  const params = body.applyPreset ? withPreset(body.connectorType, body.parameters) : body.parameters
  await withActor(deps.db, user.id, async (tx) => {
    await tx.insert(connectors).values({
      id,
      name: body.name,
      description: body.description,
      connectorType: body.connectorType,
      endpoint: body.endpoint,
      createdBy: user.id,
      updatedBy: user.id,
    })
    const { rows } = buildParameterRows(id, params, [], deps.secretsKey)
    if (rows.length) await tx.insert(connectorParameters).values(rows)
    const scripts = buildScriptRows(id, body.scripts, [])
    if (scripts.length) await tx.insert(connectorScripts).values(scripts)
  })
  return getConnector(deps, id)
}

/** Manual save: one request ⇒ one transaction ⇒ at most one new version. */
export async function saveConnector(
  deps: ServiceDeps,
  user: UserRef,
  id: string,
  body: SaveConnectorBody,
): Promise<ConnectorDetail> {
  await withActor(
    deps.db,
    user.id,
    async (tx) => {
      await lockConnectorForEdit(tx, id, body.expectedVersion) // 404 / 409
      const existing = await tx.select().from(connectorParameters).where(eq(connectorParameters.connectorId, id))
      const { rows, rotated } = buildParameterRows(id, body.parameters, existing, deps.secretsKey)
      await tx
        .update(connectors)
        .set({
          name: body.name,
          description: body.description,
          connectorType: body.connectorType,
          endpoint: body.endpoint,
        })
        .where(eq(connectors.id, id))
      await tx.delete(connectorParameters).where(eq(connectorParameters.connectorId, id))
      if (rows.length) await tx.insert(connectorParameters).values(rows)
      const existingScripts = await tx
        .select({ id: connectorScripts.id })
        .from(connectorScripts)
        .where(eq(connectorScripts.connectorId, id))
      const scripts = buildScriptRows(id, body.scripts, existingScripts)
      await tx.delete(connectorScripts).where(eq(connectorScripts.connectorId, id))
      if (scripts.length) await tx.insert(connectorScripts).values(scripts)
      for (const key of rotated) {
        await tx.insert(activityEvents).values({ connectorId: id, userId: user.id, action: `Rotated secret "${key}"` })
      }
    },
    { changeNote: body.changeNote },
  )
  return getConnector(deps, id)
}

export async function deleteConnector({ db }: ServiceDeps, user: UserRef, id: string): Promise<void> {
  await withActor(db, user.id, async (tx) => {
    const [row] = await tx
      .update(connectors)
      .set({ deletedAt: new Date(), deletedBy: user.id })
      .where(and(eq(connectors.id, id), isNull(connectors.deletedAt)))
      .returning({ version: connectors.currentVersion })
    if (!row) throw notFound()
    await tx.insert(activityEvents).values({
      connectorId: id,
      userId: user.id,
      action: 'Deleted connector',
      version: row.version,
    })
  })
}

export async function purge({ db }: ServiceDeps, user: UserRef, id: string): Promise<void> {
  await withActor(db, user.id, (tx) => purgeConnector(tx, id))
}

// ── Versions ────────────────────────────────────────────────────────────────

const author = alias(users, 'author')

const versionFields = {
  version: cv.version,
  parentVersion: cv.parentVersion,
  changeKind: cv.changeKind,
  restoredFromVersion: cv.restoredFromVersion,
  changedFields: cv.changedFields,
  changeNote: cv.changeNote,
  configHash: cv.configHash,
  createdAt: cv.createdAt,
  createdById: cv.createdBy,
  createdByName: author.username,
  archivedAt: cv.archivedAt,
  frozenDownloadCount: cv.downloadCount,
  liveDownloadCount: sql<number>`(SELECT count(*)::int FROM connector_downloads d
    WHERE d.connector_id = ${cv.connectorId} AND d.version = ${cv.version})`,
}

function selectVersions(db: Database) {
  return db.select(versionFields).from(cv).innerJoin(author, eq(author.id, cv.createdBy))
}

type VersionRow = Awaited<ReturnType<typeof selectVersions>>[number]

function toVersionSummary(v: VersionRow) {
  const archived = v.archivedAt !== null
  return {
    version: v.version,
    parentVersion: v.parentVersion,
    changeKind: v.changeKind,
    restoredFromVersion: v.restoredFromVersion,
    changedFields: v.changedFields,
    changeNote: v.changeNote,
    summary: describeVersion(v),
    configHash: v.configHash,
    createdBy: { id: v.createdById, username: v.createdByName },
    createdAt: v.createdAt,
    /** Archived by retention: content gone, entry and download count kept. */
    archived,
    archivedAt: v.archivedAt,
    /** Frozen at archive time for archived versions; live otherwise. */
    downloadCount: archived ? (v.frozenDownloadCount ?? 0) : v.liveDownloadCount,
  }
}

export async function listVersions(
  { db }: ServiceDeps,
  id: string,
  opts: { limit: number; beforeVersion?: number },
) {
  await ensureLive(db, id)
  const rows = await selectVersions(db)
    .where(and(eq(cv.connectorId, id), opts.beforeVersion ? lt(cv.version, opts.beforeVersion) : undefined))
    .orderBy(desc(cv.version))
    .limit(opts.limit)
  const items = rows.map(toVersionSummary)
  return { items, nextBeforeVersion: items.length === opts.limit ? items[items.length - 1].version : null }
}

export async function getVersion({ db }: ServiceDeps, id: string, version: number) {
  await ensureLive(db, id)
  const [row] = await db
    .select({
      ...versionFields,
      name: cv.name,
      description: cv.description,
      connectorType: cv.connectorType,
      endpoint: cv.endpoint,
      parameters: cv.parameters,
      scripts: cv.scripts,
    })
    .from(cv)
    .innerJoin(author, eq(author.id, cv.createdBy))
    .where(and(eq(cv.connectorId, id), eq(cv.version, version)))
  if (!row) throw new HttpError(404, 'version_not_found', 'Version not found')
  const meta = toVersionSummary(row)
  if (meta.archived) {
    throw new HttpError(410, 'version_archived', 'This version is archived; its content is no longer available', {
      version: meta,
    })
  }
  return {
    ...meta,
    config: {
      name: row.name,
      description: row.description,
      connectorType: row.connectorType,
      endpoint: row.endpoint,
      parameters: row.parameters,
      scripts: row.scripts ?? [],
    },
  }
}

export async function restoreVersion(
  deps: ServiceDeps,
  user: UserRef,
  id: string,
  version: number,
  body: { expectedVersion: number; changeNote?: string },
): Promise<ConnectorDetail> {
  await withActor(
    deps.db,
    user.id,
    async (tx) => {
      await lockConnectorForEdit(tx, id, body.expectedVersion)
      await restoreConnectorVersion(tx, id, version) // AB003 → 404, AB007 → 410
    },
    { changeNote: body.changeNote },
  )
  return getConnector(deps, id)
}

// ── Activity timeline (versions + events) ───────────────────────────────────

export interface TimelineEntry {
  kind: 'version' | 'event'
  at: Date
  user: string
  action: string
  version: number | null
  changeKind?: VersionChangeKind
  changedFields?: string[]
  changeNote?: string | null
  archived?: boolean
}

interface TimelineRow extends Record<string, unknown> {
  kind: 'version' | 'event'
  connector_id: string
  version: number | null
  change_kind: VersionChangeKind | null
  restored_from_version: number | null
  changed_fields: string[] | null
  change_note: string | null
  action: string | null
  username: string
  created_at: string | Date
  archived: boolean | null
}

function toTimelineEntry(r: TimelineRow): TimelineEntry {
  if (r.kind === 'event') {
    return { kind: 'event', at: new Date(r.created_at), user: r.username, action: r.action ?? '', version: r.version }
  }
  const changeKind = r.change_kind as VersionChangeKind
  const changedFields = r.changed_fields ?? []
  return {
    kind: 'version',
    at: new Date(r.created_at),
    user: r.username,
    action: describeVersion({ changeKind, changedFields, restoredFromVersion: r.restored_from_version }),
    version: r.version,
    changeKind,
    changedFields,
    changeNote: r.change_note,
    archived: r.archived ?? false,
  }
}

function timelineQuery(connectorIds: string[], opts: { limit?: number; before?: string }) {
  const ids = sql.join(connectorIds.map((id) => sql`${id}::uuid`), sql`, `)
  return sql<TimelineRow>`
    SELECT * FROM (
      SELECT 'version' AS kind, v.connector_id, v.version, v.change_kind, v.restored_from_version,
             v.changed_fields, v.change_note, NULL AS action, u.username, v.created_at,
             (v.archived_at IS NOT NULL) AS archived
        FROM connector_versions v JOIN users u ON u.id = v.created_by
       WHERE v.connector_id IN (${ids})
      UNION ALL
      SELECT 'event', e.connector_id, e.version, NULL, NULL, NULL, NULL, e.action, u.username, e.created_at, NULL
        FROM activity_events e JOIN users u ON u.id = e.user_id
       WHERE e.connector_id IN (${ids})
    ) t
    ${opts.before ? sql`WHERE t.created_at < ${opts.before}::timestamptz` : sql``}
    ORDER BY t.created_at DESC, t.kind DESC
    ${opts.limit ? sql`LIMIT ${opts.limit}` : sql``}`
}

export async function activityTimeline({ db }: ServiceDeps, id: string, opts: { limit: number; before?: string }) {
  await ensureLive(db, id)
  const rows = await db.execute<TimelineRow>(timelineQuery([id], opts))
  const items = rows.map(toTimelineEntry)
  return { items, nextBefore: items.length === opts.limit ? items[items.length - 1].at.toISOString() : null }
}

// ── One-time import of browser-stored connectors ────────────────────────────

export async function importConnectors(deps: ServiceDeps, user: UserRef, body: ImportConnectorsBody) {
  const imported: { importKey: string; id: string }[] = []
  const skipped: { importKey: string; id: string }[] = []
  await withActor(
    deps.db,
    user.id,
    async (tx) => {
      for (const item of body.connectors) {
        const [existing] = await tx
          .select({ id: connectors.id })
          .from(connectors)
          .where(eq(connectors.importKey, item.id))
        if (existing) {
          skipped.push({ importKey: item.id, id: existing.id })
          continue
        }
        const id = randomUUID()
        await tx.insert(connectors).values({
          id,
          name: item.name?.trim().slice(0, 120) || 'Imported connector',
          description: item.description ?? '',
          connectorType: toConnectorTypeSlug(item.connectorType ?? '') ?? 'custom',
          endpoint: (item.endpoint ?? '').trim(),
          createdBy: user.id,
          updatedBy: user.id,
          importKey: item.id,
        })
        const inputs: ParameterInput[] = item.parameters.map((p) => ({
          key: p.key.trim().slice(0, 128),
          type: p.type,
          required: p.required,
          value: p.value ?? (p.type === 'secret' ? null : ''),
        }))
        const { rows } = buildParameterRows(id, inputs, [], deps.secretsKey)
        if (rows.length) await tx.insert(connectorParameters).values(rows)
        imported.push({ importKey: item.id, id })
      }
    },
    { changeKind: 'import', changeNote: 'Imported from browser storage' },
  )
  return { imported, skipped }
}

// ── Analytics dataset ───────────────────────────────────────────────────────

/**
 * Every live connector with its (masked) parameters and activity timeline:
 * the input for the existing client-side analytics charts. Fine at
 * workspace scale; server-side aggregates are planned for M5.
 */
export async function analyticsDataset({ db }: ServiceDeps) {
  const rows = await selectSummaries(db).orderBy(asc(ov.createdAt))
  if (rows.length === 0) return { connectors: [] }
  const ids = rows.map((r) => r.id)
  const [params, timeline] = await Promise.all([
    db
      .select()
      .from(connectorParameters)
      .where(inArray(connectorParameters.connectorId, ids))
      .orderBy(connectorParameters.connectorId, connectorParameters.position),
    db.execute<TimelineRow>(timelineQuery(ids, {})),
  ])
  return {
    connectors: rows.map((r) => ({
      ...toSummary(r),
      parameters: params.filter((p) => p.connectorId === r.id).map(toParameterView),
      activity: timeline
        .filter((t) => t.connector_id === r.id)
        .map(toTimelineEntry)
        .map(({ user, action, at }) => ({ user, action, at })),
    })),
  }
}
