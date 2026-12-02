# M1 database schema: feed connectors with DB-level versioning

**Status:** implemented through Milestone 5.

- **M4 adds connector scripts** (Python / JavaScript) as versioned configuration.
- **Review 2 decisions** are in place: retention archives versions (7 days recommended, max 14); the creator or `system_default` can purge.
- **Used by the API** described in [`API.md`](API.md).

**What to look at:**

| File | What it is |
|---|---|
| [`server/src/db/schema.ts`](../../server/src/db/schema.ts) | Drizzle schema: tables, enums, constraints, indexes |
| [`server/drizzle/0001_connectors_schema.sql`](../../server/drizzle/0001_connectors_schema.sql) | Generated table migration |
| [`server/drizzle/0002_connector_versioning.sql`](../../server/drizzle/0002_connector_versioning.sql) | Hand-written: versioning triggers and functions, append-only guards, search index, view |
| [`server/drizzle/0003_retention_and_system_user.sql`](../../server/drizzle/0003_retention_and_system_user.sql) | Generated: `users.is_system`, retention index, version FKs replaced (see §2, Retention) |
| [`server/drizzle/0004_retention_purge_policies.sql`](../../server/drizzle/0004_retention_purge_policies.sql) | Hand-written: `system_default` seed, retention by deletion (superseded by 0006), creator-only purge (superseded by 0006) |
| [`server/drizzle/0005_archive_versions.sql`](../../server/drizzle/0005_archive_versions.sql) | Generated: archive columns on versions; composite FKs from downloads/activity restored |
| [`server/drizzle/0007_connector_scripts.sql`](../../server/drizzle/0007_connector_scripts.sql) | Generated: `connector_scripts` table (+ CHECKs), `connector_versions.scripts` |
| [`server/drizzle/0008_scripts_versioning.sql`](../../server/drizzle/0008_scripts_versioning.sql) | Hand-written: scripts in the snapshot, capture trigger, restore and archive; `script_count` in the view |
| [`server/drizzle/0006_archive_retention_and_purge.sql`](../../server/drizzle/0006_archive_retention_and_purge.sql) | Hand-written: `archive_connector_versions()` (max 14 days), purge by creator **or system user**, restore refuses archived versions, downloads of archived versions rejected |
| [`server/src/config/retention.ts`](../../server/src/config/retention.ts), [`server/src/jobs/versionRetention.ts`](../../server/src/jobs/versionRetention.ts) | `VERSION_RETENTION_DAYS` parsing and the hourly archiving job |
| [`server/src/db/versioning.ts`](../../server/src/db/versioning.ts) | App-side write contract (`withActor`, optimistic locking, restore, error mapping) |
| [`db/schema.sql`](db/schema.sql) | Full generated DDL (`pg_dump`), as a single reference |
| `server/src/db/__tests__/`, `server/src/routes/__tests__/`, `server/src/lib/__tests__/` | 138 tests against real Postgres 16 (DB, HTTP API, package builder) |

---

## 1. At a glance

```mermaid
erDiagram
    users ||--o{ connectors : "created_by / updated_by / deleted_by"
    connectors ||--o{ connector_parameters : "working copy (cascade)"
    connectors ||--o{ connector_scripts : "working copy (cascade)"
    connectors ||--|{ connector_versions : "history (restrict)"
    connector_versions ||--o{ connector_downloads : "(connector_id, version)"
    connector_versions |o--o{ activity_events : "(connector_id, version) optional"
    users ||--o{ connector_versions : "created_by (author)"
    users ||--o{ connector_downloads : user_id
    users ||--o{ activity_events : user_id

    users {
        serial id PK
        varchar username UK
        bool is_system "system_default: jobs only, can't log in"
    }

    connectors {
        uuid id PK
        varchar name "not blank"
        text description
        connector_type connector_type "enum slug"
        text endpoint
        int current_version "head pointer, trigger-maintained"
        int created_by FK
        int updated_by FK "author of latest version"
        timestamptz updated_at "time of latest version"
        timestamptz deleted_at "soft delete"
        varchar import_key UK "idempotent import"
    }
    connector_parameters {
        uuid id PK
        uuid connector_id FK
        int position "unique per connector, DEFERRABLE"
        varchar key
        parameter_type type
        bool required
        text value "NULL for secrets (CHECK)"
        text secret_ciphertext "secrets only (CHECK)"
    }
    connector_scripts {
        uuid id PK
        uuid connector_id FK
        int position "unique per connector, DEFERRABLE"
        varchar filename "safe name, .py/.js/.mjs, unique (case-insensitive)"
        script_language language "python | javascript (must match extension)"
        text content "<= 64 KB"
    }
    connector_versions {
        uuid id PK
        uuid connector_id FK
        int version "1..n gap-free, UK with connector_id"
        int parent_version "version - 1"
        version_change_kind change_kind
        int restored_from_version
        varchar name "snapshot"
        jsonb parameters "snapshot, no secret values (NULL once archived)"
        timestamptz archived_at "set by retention"
        int download_count "frozen at archive time"
        varchar config_hash "sha256"
        text_array changed_fields
        text change_note
        int created_by FK "author"
    }
    connector_downloads {
        bigint id PK
        uuid connector_id FK
        int version FK "exact version packaged"
        int user_id FK
        download_format format
        int size_bytes
    }
    activity_events {
        bigint id PK
        uuid connector_id FK
        int user_id FK
        text action
        int version FK "optional"
    }
```

| Table | Role | Mutability |
|---|---|---|
| `connectors` | Working copy (head) of each connector | Mutable; soft delete |
| `connector_parameters` | Ordered parameters of the working copy | Mutable |
| `connector_scripts` | Python / JavaScript files shipped with the connector (M4) | Mutable; versioned like parameters |
| `connector_versions` | **Immutable snapshot per save** | **Append-only**. Retention may only *archive* (drop content, keep the entry and its download count). Rows are removed only by purge. |
| `connector_downloads` | One row per completed download (M4 writes, M5 reads) | Append-only |
| `activity_events` | Audit of non-config events (downloads, deletes, secret rotations) | Append-only |
| `connector_overview` (view) | Live connectors plus the Ready/Draft rule, for listing, filtering and sorting | n/a |

---

## 2. How versioning works

### The rule

> **Every committed transaction that changes a connector's configuration produces exactly one new, immutable version, authored by the transaction's actor. The database enforces this, not the app.**

“Configuration” means:

- `name`, `description`, `connector_type` and `endpoint`;
- the ordered parameters: `key`, `type`, `required`, `value`, and for secrets only *whether a value is set*;
- **since M4, the ordered scripts**: `filename`, `language` and `content`.

**Hash stability for existing connectors.** The snapshot only includes a `scripts` key when the connector has scripts, so every pre-M4 snapshot (and hash) stays byte-identical, and the 0008 migration creates no spurious versions.

### Mechanism

1. Two **`DEFERRABLE INITIALLY DEFERRED` constraint triggers**, on `connectors` (only the config columns) and on `connector_parameters` (insert, update, delete), fire **at COMMIT**. By then all of the transaction's statements have run.
2. `connector_capture_version()` locks the head row and builds a canonical JSONB snapshot. It then compares the snapshot's `sha256` to the latest version:
   - **Same hash:** do nothing. This covers no-op saves, secret rotation, and later trigger firings in the same commit.
   - **Different hash:** insert `version = latest + 1` with `parent_version`, `change_kind`, `changed_fields`, `change_note` and author. Then move the head (`connectors.current_version`, `updated_at`, `updated_by`).
3. The author comes from the transaction setting `app.user_id`, which `withActor()` sets. **If no actor is set, the commit fails with `AB001`** and nothing is persisted. History can't get an anonymous entry.

Because of this, anything that writes to the tables gets versioned: the API, a seed script, or a DBA in `psql`. Editing the name, the endpoint and three parameters in one request produces **one** version, not five.

**With manual save (decision 1), one click on Save is one request, which is one transaction, which is one version.** There's no autosave traffic, so versions map 1:1 to deliberate saves.

### Real output: the lifecycle of one connector

This was run against a freshly migrated database:

| Step | What happened |
|---|---|
| 1 | shivam creates the connector with the REST preset (connector + 3 params, one transaction) |
| 2 | priya sets the `api_key` secret |
| 3 | priya rotates `api_key` |
| 4 | alex renames and moves to the EU endpoint, with the note “Move to EU region” |
| 5 | alex downloads v3 |
| 6 | shivam restores v2 |

```
 version | parent |  kind   | from | author |       name        | changed_fields  |       note        |    hash
---------+--------+---------+------+--------+-------------------+-----------------+-------------------+------------
       1 |        | create  |      | shivam | Shopify Orders    | {}              |                   | f9906b174d
       2 |      1 | update  |      | priya  | Shopify Orders    | {parameters}    |                   | 96a5550b16   ← secret set: hasValue false→true
       3 |      2 | update  |      | alex   | Shopify Orders EU | {name,endpoint} | Move to EU region | ea0050cad0   (step 3, the rotation: no version)
       4 |      3 | restore |    2 | shivam | Shopify Orders    | {name,endpoint} |                   | 96a5550b16   ← same hash as v2
```

Attempting `UPDATE connector_versions …` returns `ERROR: connector_versions is append-only: UPDATE is not allowed`.

### What does and doesn't create a version

| Action | New version? | Why |
|---|---|---|
| Create connector (+ params in the same transaction) | ✅ v1 `create` (or `import`) | |
| Save edits to any config field or parameter, including a reorder | ✅ `update` with `changed_fields` | One version per Save |
| Save with identical values | ❌ | Hash unchanged (the UI also disables Save when nothing changed) |
| Secret goes from empty to set, or set to cleared | ✅ | Readiness changes |
| **Secret rotation** (set → a different value) | ❌ | Secret values aren't versioned. Record an `activity_events` row instead. |
| Soft delete / undelete | ❌ | Not a config change. Record an `activity_events` row. |
| Restore version N | ✅ `restore`, `restored_from_version = N` | Revert-style (see below) |

### Restore is revert-style, not a rewind

`restore_connector_version(id, N)` writes version N's content back into the working copy. The triggers then record that state as a **new** version (`kind = restore`). History only moves forward, so nothing after N is lost, and a restore can itself be undone. Secrets aren't in snapshots, so **current secret values are kept**, matched by parameter id and then by key.

### Secrets never enter history

Parameters store secrets in a separate `secret_ciphertext` column. A `CHECK` constraint guarantees that a secret's plaintext `value` column is always NULL, and that a non-secret never carries ciphertext. Snapshots record only `hasValue`. A leaked key can therefore be rotated without old copies lingering in version history. A test asserts that no ciphertext ever appears in `connector_versions`.

### Concurrency

- **Serialization:** the capture function takes `SELECT … FOR NO KEY UPDATE` on the head row, so concurrent editors of one connector commit one after the other and version numbers stay gap-free. `UNIQUE (connector_id, version)` is the backstop.
  - *Found by the tests:* my first draft used `FOR UPDATE`. That **deadlocked** when one user edited a field while another added a parameter, because `FOR UPDATE` conflicts with the `KEY SHARE` lock a foreign-key check takes. `NO KEY UPDATE` avoids that conflict; there's a regression test.
- **Optimistic concurrency for the API:** `current_version` is the edit token. `lockConnectorForEdit(tx, id, expectedVersion)` throws `VersionConflictError` if someone committed in between, and the API will map that to `409 conflict` (Mock 09's “priya changed this connector — Reload”).

### Retention archives; purge removes

Every history table is append-only: `UPDATE`, `DELETE` and `TRUNCATE` raise `AB002`. Hard-deleting a connector that has history is blocked by `ON DELETE RESTRICT`. Normal deletes are soft (`deleted_at`/`deleted_by`).

**Retention archives versions; it never deletes them (review 2, decision 2).** `archive_connector_versions(interval)` handles versions older than the window. The app passes `VERSION_RETENTION_DAYS`: **7 days recommended, 14 maximum**, enforced both by the app (which won't start otherwise) and by the function itself. For each such version it:

- drops the config content (`name`, `description`, `connector_type`, `endpoint` and `parameters` become `NULL`);
- keeps the entry: number, author, time, `change_kind`, `changed_fields`, note and `config_hash`;
- **freezes `download_count`** (how many times that version was downloaded) and sets `archived_at`/`archived_by`.

CHECK constraints guarantee content is present **iff** the version is active, and that the archive metadata is all set or all unset.

The guard trigger allows exactly one `UPDATE`: active → archived, dropping content only, never the head version. Any attempt to rewrite history fields, or to touch the **current version**, raises `AB002`.

Other properties of retention:

- **It only runs as a system user** (`AB006`), single-runner through an advisory lock, on server start and then hourly, or on demand with `npm run db:archive-versions`.
- **Downloads and activity keep real composite FKs to versions**, because version rows never disappear. A new download of an archived version is rejected (`AB007`); there's no content left to package.
- **Restoring an archived version is refused** (`AB007`, HTTP `410`). The API serves an archived version as `410` with its metadata and frozen download count.

**Purge removes everything, and only the creator or a system user may do it (review 2, decision 3).** `purge_connector(id)` permanently removes a connector with all its versions, downloads and activity. The actor must be the connector's `created_by` **or** a system user, so `system_default` can clean up after a creator has left, via `npm run db:purge-connector -- <id>`. Anyone else gets `AB005 not_creator` (HTTP `403`); no actor gets `AB001`; an unknown connector gets `AB004`.

### System user (decision 4)

Migration 0004 seeds **`system_default`** (`users.is_system = true`). Maintenance scripts and the retention job act as this user through `withSystemActor()`, so their changes are attributed in version history like any other author.

It can't be used to sign in:

- its `password_hash` is `'!'`, which no bcrypt comparison can match;
- `/api/auth/login` rejects `is_system` users explicitly;
- registering the name returns `409 username_taken`.

The seed is a plain `INSERT`, so if a human had already registered `system_default` the migration **fails loudly** instead of silently turning their account into the system actor.

## 3. Table reference

### `users` (existing, extended)

`is_system boolean NOT NULL DEFAULT false` was added. Only `system_default` has it set.

### `connectors` (working copy)

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | `gen_random_uuid()` |
| `name` | `varchar(120)` | CHECK not blank |
| `description` | `text` | default `''` |
| `connector_type` | enum `connector_type` | `rest_api · rss_atom · webhook · csv_file · custom` |
| `endpoint` | `text` | default `''`; format is judged by the view, not rejected on write (autosave of half-typed URLs) |
| `current_version` | `int` | Head pointer and optimistic-lock token. **Trigger-maintained**: 0 until the creating transaction commits. |
| `created_by` | FK users | |
| `updated_by`, `updated_at` | FK users, `timestamptz` | Author and time of the **latest version**. Trigger-maintained. |
| `deleted_at`, `deleted_by` | `timestamptz`, FK users | Soft delete; CHECK that both or neither are set |
| `import_key` | `varchar(64)` UNIQUE | The old localStorage id, which makes the one-time import idempotent |

Indexes: `(updated_at DESC)` and `(connector_type, updated_at DESC)`, both partial on live rows. GIN trigram on `name || ' ' || description || ' ' || endpoint` (live rows) for `ILIKE '%term%'` search.

### `connector_parameters`

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | Stable across versions (snapshots keep it, and restore reuses it) |
| `connector_id` | FK connectors, `ON DELETE CASCADE` | |
| `position` | `int ≥ 0` | `UNIQUE (connector_id, position) DEFERRABLE INITIALLY DEFERRED`, so reorders can swap positions mid-transaction |
| `key` | `varchar(128)` | Deliberately **not** unique: the editor allows blank or duplicate rows mid-edit. The view flags them. |
| `type` | enum `parameter_type` | `string · number · boolean · secret` |
| `required` | `bool` | |
| `value` | `text` | Non-secret value; **NULL iff secret** (CHECK) |
| `secret_ciphertext` | `text` | AES-256-GCM ciphertext produced by the app (key from `SECRETS_KEY`, added with the API) |

### `connector_scripts` (M4)

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | Stable across versions (restore reuses it) |
| `connector_id` | FK connectors, `ON DELETE CASCADE` | |
| `position` | `int ≥ 0` | `UNIQUE (connector_id, position) DEFERRABLE`, so reorders are allowed mid-transaction |
| `filename` | `varchar(100)` | CHECK `^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(py\|js\|mjs)$` (no paths, no hidden files); unique index on `(connector_id, lower(filename))` |
| `language` | enum `script_language` | `python` · `javascript`; CHECK that it matches the extension |
| `content` | `text` | CHECK `octet_length <= 65536` |

Limits: 10 scripts per connector (API). Scripts are packaged under `scripts/` in the ZIP and **never executed** by App Builder.

### `connector_versions` (immutable)

Once archived, the five snapshot columns are `NULL`, `archived_at`/`archived_by` are set, and `download_count` holds the frozen count.

| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | |
| `connector_id`, `version` | FK, `int ≥ 1` | `UNIQUE (connector_id, version)`, which is also the FK target for downloads and activity |
| `parent_version` | `int` | CHECK: NULL for v1, else `version − 1` |
| `change_kind` | enum | `create · update · restore · import` |
| `restored_from_version` | `int` | CHECK: set iff `restore`, and `< version` |
| `name`, `description`, `connector_type`, `endpoint` | | Snapshot |
| `parameters` | `jsonb` | Ordered `[{id,key,type,required,value,hasValue}]`; `value` is NULL for secrets; CHECK that it's an array |
| `scripts` | `jsonb` | Ordered `[{id,filename,language,content}]`, or NULL when the connector had no scripts (and once archived) |
| `config_hash` | `varchar(64)` | sha256 of the canonical snapshot. Equal hash means equal config. |
| `changed_fields` | `text[]` | Subset of `{name,description,connectorType,endpoint,parameters}` compared with the parent |
| `change_note` | `text` | From `withActor(…, { changeNote })` |
| `created_by`, `created_at` | FK users, `timestamptz` | Author and time |

### `connector_downloads` (append-only)

`(connector_id, version)` is a **composite FK** to `connector_versions` (versions are archived, never deleted, so the FK always holds). A trigger rejects new downloads of an **archived** version (`AB007`). Other columns: `user_id`, `format` (`zip · json`), `size_bytes ≥ 0`, `created_at`. Indexes: `(connector_id, created_at)` for per-connector metrics, `(created_at)` for workspace metrics.

### `activity_events` (append-only)

`connector_id`, `user_id`, `action` (English audit text, the same convention as today), optional `version` (composite FK; may point at an archived version), `created_at`. Index: `(connector_id, created_at DESC)`. The Activity tab will merge these with `connector_versions` (using `changed_fields`, e.g. “Updated name, endpoint”).

### `connector_overview` (view): the single Ready/Draft rule

Live connectors only, with `parameter_count`, `has_valid_endpoint`, `missing_required_count`, `blank_key_count`, `duplicate_key_count` and `status`. A connector is **`ready`** only when all four of these hold:

1. The endpoint looks like `scheme://host…`.
2. Every required parameter has a value (for secrets: ciphertext present).
3. No key normalizes to an empty env-var name.
4. No two keys normalize to the same env-var name. `api-key` and `API_KEY` both become `API_KEY` in `.env.example`; `connector_env_var_name()` is the shared rule the ZIP builder will use.

Otherwise the status is `draft`. The counts drive Mock 03's readiness checklist.

### Functions and error codes

| Function | Purpose |
|---|---|
| `connector_config_snapshot(id) → jsonb`, `connector_config_hash(jsonb)` | Canonical snapshot and hash |
| `connector_capture_version(id)` | Called by the deferred triggers |
| `restore_connector_version(id, version)` | Revert-style restore |
| `archive_connector_versions(interval) → int` | Retention: archive versions older than the window (≤ 14 days); system actor only; never the head; single-runner |
| `purge_connector(id)` | Permanent delete of a connector and its history: creator **or** system user |
| `reject_download_of_archived_version()` | Insert trigger on downloads |
| `connector_env_var_name(key)` | `.env` name normalization |

| SQLSTATE | Meaning | API mapping (via `versioningErrorCode()`) |
|---|---|---|
| `AB001` | Config change committed without `app.user_id` | `actor_missing` (500: programming error) |
| `AB002` | Attempt to modify append-only history | `history_immutable` |
| `AB003` | Restore target version doesn't exist | `version_not_found` → 404 |
| `AB004` | Restore on a deleted connector, or purge of an unknown one | `connector_deleted` → 404 |
| `AB005` | Purge by someone other than the creator or a system user | `not_creator` → 403 |
| `AB006` | Retention run by a non-system actor | `system_actor_required` (500: programming error) |
| `AB007` | Restore or download of an archived version | `version_archived` → 410 |

---

## 4. The write contract for M1 routes

```ts
// Every write goes through withActor; one request = one transaction = at most one version.
await withActor(db, req.user.id, async (tx) => {
  await lockConnectorForEdit(tx, id, body.expectedVersion) // → 409 on VersionConflictError
  await tx.update(connectors).set({ name: body.name }).where(eq(connectors.id, id))
  // …replace parameters…
}, { changeNote: body.note })
// After commit, re-read connectors.current_version and return it as the new edit token.
```

Don't use `SET CONSTRAINTS ALL IMMEDIATE` in these transactions; it would create intermediate versions. Don't use `drizzle-kit push` either: it doesn't know about the hand-written objects in 0002. Use `db:generate` and `db:migrate`.

---

## 5. Changes from `PLAN.md` (please review)

| PLAN.md said | Now | Why |
|---|---|---|
| A “build number” assigned at download time when the config hash changes | **Replaced by real versions.** Downloads reference `(connector_id, version)`. | Versioning covers it exactly. The UI should say “version 8” / `shopify-orders-v8.zip`, not “build 8”; Mocks 04/05 need that wording change in M4. |
| `connector_type` enum with display labels (`'REST API'`) | Stable slugs (`rest_api`), with labels in `CONNECTOR_TYPE_LABELS` | Renaming a label later needs no data migration |
| Secret ciphertext stored in `value` | A separate `secret_ciphertext` column, CHECK-enforced | The database itself guarantees plaintext can't land in a secret |
| Activity log written for every field edit | Field edits come from `connector_versions.changed_fields`; `activity_events` holds non-config events | No duplicated sources of truth |
| Readiness rule in a server function | In the `connector_overview` view | Listing can filter and sort by status in SQL; one definition |

---

## 6. Review decisions

### Review 1

| # | Decision | Implemented as |
|---|---|---|
| 1 | **Manual save only**, with a prompt before leaving with unsaved changes | One Save = one `PUT` = one version (M2 UI, M1 API) |
| 2 | Retention env-controlled, 7 days | `VERSION_RETENTION_DAYS` (refined in review 2) |
| 3 | Only the creator can purge | Refined in review 2 |
| 4 | System user `system_default` for maintenance | Seeded in 0004; `withSystemActor()`; can't log in |

### Review 2

| # | Decision | Implemented as |
|---|---|---|
| 1 | **7 days recommended, 14 maximum** | `versionRetentionDays()` rejects values outside 1–14, and `archive_connector_versions()` rejects windows over 14 days |
| 2 | **Expired versions become archived entries that keep how many times they were downloaded** | Archive-in-place (0005/0006): content dropped, `download_count` frozen, FKs restored, shown as *Archived · N downloads* in the Versions tab |
| 3 | **`system_default` can purge too** | `purge_connector()` allows creator or system user; `npm run db:purge-connector` |
| 4 | Logout with unsaved edits prompts | Logout navigates through the leave guard first (frontend) |
| 5 | Secret rotations are not versioned | The save endpoint writes a `Rotated secret "key"` activity event |

No open questions remain on the schema.

## 7. Verification

Run from `server/` with Postgres up (`docker compose up -d postgres`):

```bash
npm run db:migrate   # applies 0001 + 0002
npm test             # 94 tests (DB + HTTP API); each run creates and drops its own throwaway database
npm run db:archive-versions   # one-off retention run as system_default
```

The tests cover:

- **Capture:** one version per multi-table transaction; no-op saves; reorder; change note and import kind; missing actor rolls back everything; soft delete.
- **Secrets:** never in history; rotation creates no version; CHECK against plaintext.
- **Immutability:** UPDATE, DELETE and TRUNCATE blocked; hard delete blocked; purge.
- **Restore:** revert semantics, hash equality, secrets kept, `AB003`/`AB004`.
- **Concurrency:** a concurrent-editor deadlock regression test, and optimistic `409`.
- **View and integrity:** all 6 Draft reasons plus the Ready case; downloads' version check and append-only guard; activity version check; import-key idempotency; blank names.
- **Policies** (`policies.test.ts`): the system user; archiving (entries kept, content dropped, download counts frozen, head never archived, idempotent); the 14-day maximum in both the app and the DB; numbering, restore and download after archiving; system-only, single-runner retention; archive mode unable to rewrite history; purge by creator or system user; env parsing.
- **HTTP API** (`connectors.api.test.ts`, 33 tests): auth, including the system user's rejected token; CORS; create with preset; write-only, connector-bound secret encryption; validation; search, facets, sort and pagination; manual save with one version, no-op, 409 conflict, keep/rotate/clear secrets; soft delete; versions, snapshots, restore, archived `410`; the activity timeline; creator purge; idempotent import; the analytics dataset.
- **Scripts** (`scripts.test.ts`): the hash is unchanged for connectors without scripts; one version per script change; restore and archive; CHECKs against path traversal, hidden files, extension mismatch, size and case-insensitive duplicates; deferrable reorder.
- **Packages and metrics** (`package.test.ts`, `downloads.api.test.ts`):
  - deterministic ZIPs with no secret values;
  - the download is recorded before the response completes;
  - metrics reconcile (list 30-day counts = per-connector totals, which sum to the workspace total);
  - time-zone validation and archived-version breakdowns.
- **Search:** the search expression matches the trigram index. Measured at 20k rows, the trigram scan takes 3.3 ms against 13.4 ms for a sequential scan.

Also checked:

- The suite passed 20/20 consecutive runs in review 0, and 10/10 after the review-1 changes.
- `drizzle-kit generate` reports **no schema drift**.
- `tsc` is clean.
- The existing register and login flow works against the migrated database.
