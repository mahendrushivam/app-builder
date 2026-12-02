import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  pgView,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core'

// ─────────────────────────────────────────────────────────────────────────────
// Schema for feed connectors (Milestone 1).
//
// Tables, columns, FKs, checks and plain indexes live here and are migrated by
// drizzle-kit. Things Drizzle can't express are in the hand-written migration
// drizzle/0002_connector_versioning.sql:
//   - the versioning triggers and functions (snapshot, capture, restore, purge)
//   - version retention → archiving (archive_connector_versions, 0006) and
//     purge by creator or system user (0006)
//   - append-only guards on history tables
//   - connector scripts: versioning trigger, deferrable position order,
//     snapshot/restore/archive support (0008)
//   - the deferrable unique (connector_id, position) on parameters
//   - the pg_trgm search index
//   - the `connector_overview` view (declared below with .existing())
// See docs/feed-connector-plan/DB_SCHEMA.md for the full design.
// ─────────────────────────────────────────────────────────────────────────────

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' })

// ── Users ───────────────────────────────────────────────────────────────────

/** Seeded by migration 0004. Actor for maintenance jobs/scripts; can't log in. */
export const SYSTEM_USERNAME = 'system_default'

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  /** System (non-human) account, e.g. system_default. Rejected by /login. */
  isSystem: boolean('is_system').notNull().default(false),
})

// ── Enums ───────────────────────────────────────────────────────────────────

// Stored as stable slugs, not display labels, so renaming "CSV / File" in the
// UI never requires a data migration. Labels are mapped in the API layer.
export const connectorType = pgEnum('connector_type', [
  'rest_api',
  'rss_atom',
  'webhook',
  'csv_file',
  'custom',
])

export const CONNECTOR_TYPE_LABELS = {
  rest_api: 'REST API',
  rss_atom: 'RSS / Atom',
  webhook: 'Webhook',
  csv_file: 'CSV / File',
  custom: 'Custom',
} as const satisfies Record<ConnectorTypeSlug, string>

export const parameterType = pgEnum('parameter_type', ['string', 'number', 'boolean', 'secret'])

/** Why a version exists. Set by the capture trigger, never by the app directly. */
export const versionChangeKind = pgEnum('version_change_kind', [
  'create', // first version of a connector
  'update', // any committed config change
  'restore', // produced by restore_connector_version()
  'import', // first version of a connector created by the localStorage/JSON import
])

export const downloadFormat = pgEnum('download_format', ['zip', 'json'])

/** Languages of connector scripts (edited in the UI with CodeMirror). */
export const scriptLanguage = pgEnum('script_language', ['python', 'javascript'])

/** Per-connector limits for scripts (also enforced by CHECKs / the API). */
export const MAX_SCRIPTS_PER_CONNECTOR = 10
export const MAX_SCRIPT_BYTES = 64 * 1024

export type ConnectorTypeSlug = (typeof connectorType.enumValues)[number]
export type ParameterType = (typeof parameterType.enumValues)[number]
export type VersionChangeKind = (typeof versionChangeKind.enumValues)[number]
export type DownloadFormat = (typeof downloadFormat.enumValues)[number]
export type ScriptLanguage = (typeof scriptLanguage.enumValues)[number]

// ── connectors: the mutable "working copy" (head) of each connector ─────────

export const connectors = pgTable(
  'connectors',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 120 }).notNull(),
    description: text('description').notNull().default(''),
    connectorType: connectorType('connector_type').notNull(),
    endpoint: text('endpoint').notNull().default(''),
    /**
     * Head pointer: the latest committed version number. Maintained only by
     * the versioning trigger (0 until the creating transaction commits). Also
     * serves as the optimistic-concurrency token for edits.
     */
    currentVersion: integer('current_version').notNull().default(0),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** Author of the latest version. Maintained by the versioning trigger. */
    updatedBy: integer('updated_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Time of the latest config change (= latest version). Maintained by the trigger. */
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    /** Soft delete. Keeps versions, downloads and activity intact for analytics. */
    deletedAt: timestamptz('deleted_at'),
    deletedBy: integer('deleted_by').references(() => users.id, { onDelete: 'restrict' }),
    /** Idempotency key for the one-time localStorage import (the old client-side id). */
    importKey: varchar('import_key', { length: 64 }).unique(),
  },
  (t) => [
    check('connectors_name_not_blank', sql`btrim(${t.name}) <> ''`),
    check('connectors_current_version_non_negative', sql`${t.currentVersion} >= 0`),
    check(
      'connectors_deleted_consistency',
      sql`(${t.deletedAt} IS NULL) = (${t.deletedBy} IS NULL)`,
    ),
    // Listing default sort + type filter, live rows only.
    index('connectors_live_updated_idx')
      .on(t.updatedAt.desc())
      .where(sql`${t.deletedAt} IS NULL`),
    index('connectors_live_type_updated_idx')
      .on(t.connectorType, t.updatedAt.desc())
      .where(sql`${t.deletedAt} IS NULL`),
  ],
)

// ── connector_parameters: ordered parameters of the working copy ────────────

export const connectorParameters = pgTable(
  'connector_parameters',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'cascade' }),
    /** 0-based order. Unique per connector via a DEFERRABLE constraint (see 0002). */
    position: integer('position').notNull(),
    /** Not unique at DB level: the editor allows blank/duplicate rows mid-edit. */
    key: varchar('key', { length: 128 }).notNull().default(''),
    type: parameterType('type').notNull().default('string'),
    required: boolean('required').notNull().default(false),
    /** Plain value for non-secret parameters; always NULL for secrets. */
    value: text('value'),
    /** AES-256-GCM ciphertext for secret parameters (encrypted in the app layer). */
    secretCiphertext: text('secret_ciphertext'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('connector_parameters_position_non_negative', sql`${t.position} >= 0`),
    // A secret can never be stored in the plaintext column, and a non-secret
    // never carries ciphertext.
    check(
      'connector_parameters_secret_storage',
      sql`CASE WHEN ${t.type} = 'secret'
            THEN ${t.value} IS NULL
            ELSE ${t.value} IS NOT NULL AND ${t.secretCiphertext} IS NULL END`,
    ),
  ],
)

// ── connector_scripts: Python / JavaScript files shipped with the connector ──
// Part of the connector's configuration: a script change creates a version,
// restore brings scripts back, and they're packaged under scripts/ in the ZIP.
// Stored and packaged only; the server never executes them.

export const connectorScripts = pgTable(
  'connector_scripts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'cascade' }),
    /** 0-based order. Unique per connector via a DEFERRABLE constraint (0008). */
    position: integer('position').notNull(),
    filename: varchar('filename', { length: 100 }).notNull(),
    language: scriptLanguage('language').notNull(),
    content: text('content').notNull().default(''),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('connector_scripts_position_non_negative', sql`${t.position} >= 0`),
    // A safe, flat file name (it becomes scripts/<filename> in the ZIP).
    check(
      'connector_scripts_filename_safe',
      sql`${t.filename} ~ '^[A-Za-z0-9_][A-Za-z0-9_.-]*\\.(py|js|mjs)$'`,
    ),
    check(
      'connector_scripts_language_matches_extension',
      sql`(${t.language} = 'python') = (${t.filename} ~ '\\.py$')`,
    ),
    check('connector_scripts_content_size', sql`octet_length(${t.content}) <= ${sql.raw(String(MAX_SCRIPT_BYTES))}`),
    uniqueIndex('connector_scripts_filename_unique').on(t.connectorId, sql`lower(${t.filename})`),
  ],
)

/** Shape of one entry in connector_versions.scripts. */
export interface ScriptSnapshot {
  id: string
  filename: string
  language: ScriptLanguage
  content: string
}

// ── connector_versions: immutable, append-only config history ───────────────
// Retention: versions older than VERSION_RETENTION_DAYS (default 7, max 14)
// are ARCHIVED by the system job, never deleted: the config content is
// dropped, while the entry (number, author, hash, changed fields) stays and
// its download count is frozen. The current (head) version is never archived.
// Rows are removed only by purge_connector() (creator or system user).

/** Shape of one entry in connector_versions.parameters. */
export interface ParameterSnapshot {
  id: string
  key: string
  type: ParameterType
  required: boolean
  /** NULL for secrets: secret values are never versioned. */
  value: string | null
  /** For secrets: whether a value was set at this version. */
  hasValue: boolean
}

export const connectorVersions = pgTable(
  'connector_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'restrict' }),
    /** 1, 2, 3… per connector, gap-free. */
    version: integer('version').notNull(),
    /** Previous version number (NULL for v1). */
    parentVersion: integer('parent_version'),
    changeKind: versionChangeKind('change_kind').notNull(),
    /** Set only when change_kind = 'restore'. */
    restoredFromVersion: integer('restored_from_version'),
    // Full snapshot of the config at this version (all NULL once archived).
    name: varchar('name', { length: 120 }),
    description: text('description'),
    connectorType: connectorType('connector_type'),
    endpoint: text('endpoint'),
    parameters: jsonb('parameters').$type<ParameterSnapshot[]>(),
    /** Script snapshot; NULL when the connector had no scripts (or once archived). */
    scripts: jsonb('scripts').$type<ScriptSnapshot[]>(),
    /** sha256 (hex) of the canonical snapshot. Identical config ⇒ identical hash. */
    configHash: varchar('config_hash', { length: 64 }).notNull(),
    /** Top-level fields that differ from the parent version, e.g. {name,parameters}. */
    changedFields: text('changed_fields').array().notNull().default(sql`'{}'::text[]`),
    /** Optional human note, e.g. "Rotate to v2 endpoint" (set via app.change_note). */
    changeNote: text('change_note'),
    createdBy: integer('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    /** Set by the retention job; the snapshot content is dropped at the same time. */
    archivedAt: timestamptz('archived_at'),
    archivedBy: integer('archived_by').references(() => users.id, { onDelete: 'restrict' }),
    /** Downloads of this version, frozen when it was archived (NULL while active). */
    downloadCount: integer('download_count'),
  },
  (t) => [
    // Also the target of the composite FKs from downloads/activity.
    unique('connector_versions_connector_version_unique').on(t.connectorId, t.version),
    check('connector_versions_version_positive', sql`${t.version} >= 1`),
    check(
      'connector_versions_parent_is_previous',
      sql`(${t.version} = 1 AND ${t.parentVersion} IS NULL) OR ${t.parentVersion} = ${t.version} - 1`,
    ),
    check(
      'connector_versions_restore_consistency',
      sql`(${t.changeKind} = 'restore') = (${t.restoredFromVersion} IS NOT NULL)
          AND (${t.restoredFromVersion} IS NULL OR ${t.restoredFromVersion} < ${t.version})`,
    ),
    check(
      'connector_versions_parameters_is_array',
      sql`${t.parameters} IS NULL OR jsonb_typeof(${t.parameters}) = 'array'`,
    ),
    // Archived ⇔ archive metadata set ⇔ content gone.
    check(
      'connector_versions_archive_metadata',
      sql`(${t.archivedAt} IS NULL) = (${t.archivedBy} IS NULL)
          AND (${t.archivedAt} IS NULL) = (${t.downloadCount} IS NULL)
          AND (${t.downloadCount} IS NULL OR ${t.downloadCount} >= 0)`,
    ),
    check(
      'connector_versions_content_iff_active',
      sql`(${t.archivedAt} IS NULL) = (${t.name} IS NOT NULL AND ${t.description} IS NOT NULL
          AND ${t.connectorType} IS NOT NULL AND ${t.endpoint} IS NOT NULL AND ${t.parameters} IS NOT NULL)`,
    ),
    index('connector_versions_created_at_idx').on(t.connectorId, t.createdAt.desc()),
    // Retention job: UPDATE … WHERE archived_at IS NULL AND created_at < cutoff.
    index('connector_versions_retention_idx')
      .on(t.createdAt)
      .where(sql`${t.archivedAt} IS NULL`),
  ],
)

// ── connector_downloads: append-only download events (M4 writes, M5 reads) ──

export const connectorDownloads = pgTable(
  'connector_downloads',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'restrict' }),
    /**
     * Exact version that was packaged. Versions are archived, never deleted,
     * so this is a real FK; a trigger (0006) also rejects new downloads of an
     * archived version (its content no longer exists to package).
     */
    version: integer('version').notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    format: downloadFormat('format').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'connector_downloads_version_fk',
      columns: [t.connectorId, t.version],
      foreignColumns: [connectorVersions.connectorId, connectorVersions.version],
    }).onDelete('restrict'),
    check('connector_downloads_size_non_negative', sql`${t.sizeBytes} >= 0`),
    index('connector_downloads_connector_created_idx').on(t.connectorId, t.createdAt),
    index('connector_downloads_created_idx').on(t.createdAt),
  ],
)

// ── activity_events: append-only audit of non-config events ─────────────────
// Config changes are already recorded as versions (with changed_fields), so
// this table holds what versions don't capture: downloads, delete/restore,
// secret rotation, imports. The Activity tab merges both.

export const activityEvents = pgTable(
  'activity_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    connectorId: uuid('connector_id')
      .notNull()
      .references(() => connectors.id, { onDelete: 'restrict' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    /** English audit text, same convention as today's activity log. */
    action: text('action').notNull(),
    /** Optional version the event refers to (composite FK; archived versions allowed). */
    version: integer('version'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'activity_events_version_fk',
      columns: [t.connectorId, t.version],
      foreignColumns: [connectorVersions.connectorId, connectorVersions.version],
    }).onDelete('restrict'),
    index('activity_events_connector_created_idx').on(t.connectorId, t.createdAt.desc()),
  ],
)

// ── connector_overview (view, created in 0002) ──────────────────────────────
// Live connectors plus the Ready/Draft rule, computed in one place so the
// listing can filter and sort on it server-side.

export const connectorOverview = pgView('connector_overview', {
  id: uuid('id').notNull(),
  name: varchar('name', { length: 120 }).notNull(),
  description: text('description').notNull(),
  connectorType: connectorType('connector_type').notNull(),
  endpoint: text('endpoint').notNull(),
  currentVersion: integer('current_version').notNull(),
  createdBy: integer('created_by').notNull(),
  updatedBy: integer('updated_by').notNull(),
  createdAt: timestamptz('created_at').notNull(),
  updatedAt: timestamptz('updated_at').notNull(),
  parameterCount: integer('parameter_count').notNull(),
  hasValidEndpoint: boolean('has_valid_endpoint').notNull(),
  missingRequiredCount: integer('missing_required_count').notNull(),
  blankKeyCount: integer('blank_key_count').notNull(),
  duplicateKeyCount: integer('duplicate_key_count').notNull(),
  status: text('status').$type<'ready' | 'draft'>().notNull(),
  scriptCount: integer('script_count').notNull(),
}).existing()
