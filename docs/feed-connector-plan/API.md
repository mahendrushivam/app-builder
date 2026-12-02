# Connectors API (Milestones 1, 4 and 5)

Base URL: `VITE_API_URL` (default `http://localhost:4000`). Implementation: [`server/src/app.ts`](../../server/src/app.ts), [`routes/connectors.ts`](../../server/src/routes/connectors.ts), [`services/connectors.ts`](../../server/src/services/connectors.ts).

## Conventions

- **Auth:** every route below requires `Authorization: Bearer <jwt>` from `/api/auth/login` or `/api/auth/register`.
  - The token's user is re-loaded on each request, so deleted accounts and system accounts (`system_default`) get `401`.
  - Any `401` makes the frontend sign out.
- **Errors** always look like `{ code, error, …details }`, the same contract as the login routes. The frontend maps `code` to localized text (`apiErrors.*`).

  | Status | `code` | When |
  |---|---|---|
  | 400 | `validation_error` | Body or query failed Zod validation (`issues[]` included) |
  | 400 | `invalid_json` | Malformed JSON body |
  | 401 | `unauthorized` | Missing, invalid or expired token, or a system account |
  | 403 | `not_creator` | Purge by someone other than the creator |
  | 404 | `not_found` / `version_not_found` | Unknown, malformed or soft-deleted connector, or unknown version |
  | 409 | `conflict` | Stale `expectedVersion`; the body includes `currentVersion` |
  | 410 | `version_archived` | The version's content was removed by retention; the body includes the version's metadata |
  | 413 | `payload_too_large` | Body over 256 kB (5 MB for `/import`) |
  | 500 | `internal_error` | Anything unexpected (logged server-side, never leaked) |
- **Connector types** are slugs: `rest_api · rss_atom · webhook · csv_file · custom`.
- **Secrets are write-only.** A `secret` parameter is always returned as `{ value: null, hasValue }`. It's encrypted at rest with AES-256-GCM (`SECRETS_KEY`), bound to its connector, and never appears in any response, version, export or log.
- **Versions:** every committed change creates exactly one immutable version (DB-enforced; see [`DB_SCHEMA.md`](DB_SCHEMA.md)). `currentVersion` is also the optimistic-concurrency token.
- **CORS:** only the origins in `CORS_ORIGIN` (comma-separated; default `http://localhost:5173`).

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/connectors` | List, search, filter, sort, paginate |
| POST | `/api/connectors` | Create (creates version 1) |
| POST | `/api/connectors/import` | One-time import of browser-stored connectors (idempotent) |
| GET | `/api/connectors/:id` | Connector with parameters |
| PUT | `/api/connectors/:id` | **Manual save** of the whole config (at most one new version) |
| DELETE | `/api/connectors/:id` | Soft delete (history kept) |
| POST | `/api/connectors/:id/purge` | Permanent delete of the connector and all history (creator only) |
| GET | `/api/connectors/:id/versions` | Version history, including archived entries and download counts |
| GET | `/api/connectors/:id/versions/:version` | One version's config snapshot (`410` if archived) |
| POST | `/api/connectors/:id/versions/:version/restore` | Restore as a new version |
| GET | `/api/connectors/:id/activity` | Merged timeline: versions + events |
| GET | `/api/analytics/dataset` | Every live connector + parameters + activity, for the analytics charts |
| GET | `/api/connectors/:id/package?readme=true` | **M4:** preview of the ZIP (files, sizes, version, warnings); not counted |
| GET | `/api/connectors/:id/download.zip?readme=true` | **M4:** the ZIP of the current version; recorded as a download |
| GET | `/api/connectors/:id/download.json` | **M4:** `connector.json` only; recorded with `format: json` |
| GET | `/api/connectors/:id/metrics/downloads?range=&tz=` | **M5:** download metrics for one connector |
| GET | `/api/connectors/:id/downloads?limit=&before=` | **M5:** raw download events (newest first) |
| GET | `/api/connectors/:id/downloads.csv` | **M5:** raw download events as CSV |
| GET | `/api/metrics/downloads?range=&tz=` | **M5:** workspace-wide download metrics |

### `GET /api/connectors`

Query parameters:

| Param | Values | Default |
|---|---|---|
| `search` | Text; case-insensitive match on name + description + endpoint. `%` and `_` are literal. Backed by the trigram index. | — |
| `type` | A connector type slug | — |
| `status` | `ready` · `draft` | — |
| `sort` | `updated_desc` · `updated_asc` · `name_asc` · `name_desc` · `created_desc` · `downloads_desc` | `updated_desc` |
| `tz` | IANA time zone for the 30-day download window | `UTC` |
| `page` | Page number | 1 |
| `pageSize` | 1–100 | 20 |

```jsonc
{
  "items": [ConnectorSummary],
  "total": 23, "page": 1, "pageSize": 20,
  // Facet counts for the filter chips: each facet ignores its own filter.
  "counts": { "byType": { "rest_api": 9, "webhook": 4 }, "byStatus": { "ready": 18, "draft": 5 } }
}
```

`ConnectorSummary`:

```jsonc
{
  "id": "uuid", "name": "Shopify Orders", "description": "", "connectorType": "rest_api",
  "endpoint": "https://api.shop.com/orders",
  "status": "draft",
  "readiness": { "hasValidEndpoint": true, "missingRequiredCount": 1, "blankKeyCount": 0, "duplicateKeyCount": 0 },
  "parameterCount": 3,
  "currentVersion": 4,
  "createdBy": { "id": 1, "username": "shivam" }, "updatedBy": { "id": 2, "username": "priya" },
  "createdAt": "…", "updatedAt": "…"
}
```

`ConnectorSummary` also has `scriptCount` and `downloads30d`. List items additionally carry `downloadsTrend: number[30]`, the daily counts behind the sparkline; they sum to `downloads30d`.

`ConnectorDetail` is a `ConnectorSummary` plus:

- `parameters: [{ id, key, type, required, value, hasValue }]`
- `scripts: [{ id, filename, language, content }]`

### `POST /api/connectors` → `201 ConnectorDetail`

```jsonc
{
  "name": "Zendesk Tickets",          // required, 1–120 chars
  "connectorType": "rest_api",        // required
  "endpoint": "",                     // optional (format checked by the Ready rule, not on write)
  "description": "",
  "parameters": [ParameterInput],     // optional
  "applyPreset": true                 // adds the type's recommended parameters that aren't present
}
```

### `PUT /api/connectors/:id` (manual save) → `200 ConnectorDetail` | `409 { code: "conflict", currentVersion }`

```jsonc
{
  "expectedVersion": 4,               // the currentVersion the client loaded
  "name": "…", "description": "…", "connectorType": "rest_api", "endpoint": "…",
  "parameters": [ParameterInput],     // full ordered list (a replace, not a patch)
  "scripts": [ScriptInput],           // full ordered list (a replace); also accepted by POST
  "changeNote": "EU rollout"          // optional, stored on the version
}
```

`ScriptInput` is `{ id?, filename, language: "python" | "javascript", content }`:

- **File name:** a flat, safe name ending in `.py`, `.js` or `.mjs`. The extension must match the language, and names are unique per connector regardless of case.
- **Limits:** at most 10 scripts per connector, and 64 KB (UTF-8) per script. Anything else is a `400 validation_error`.
- **Backstop:** the same rules are DB CHECK constraints.
- **Versioning:** script edits create a version (`changedFields: ["scripts"]`) and are restored with the version.
- **Storage only:** scripts are never executed by the server. The request body limit for connector routes is 1 MB.

`ParameterInput` is `{ id?, key, type, required, value? }`:

- **Non-secret:** `value` is the value.
- **Secret:** `value` **omitted** keeps the stored secret; a string sets or replaces it; `null` or `''` clears it.
- **Rotation:** replacing an existing secret doesn't create a version (config unchanged). It writes an activity event instead: `Rotated secret "api_key"`.
- **Ids:** an `id` is kept only if it already belongs to this connector; otherwise the server assigns one.
- **No-op saves:** a save that changes nothing returns the same `currentVersion`.

### `DELETE /api/connectors/:id` → `204`

Soft delete. The connector disappears from the list and returns `404` from then on. Versions, downloads and activity are kept, and a `Deleted connector` event is recorded.

### `POST /api/connectors/:id/purge` → `204` | `403 not_creator`

Permanently removes the connector and all its history. Allowed for the **creator**. `system_default` can also purge, through `npm run db:purge-connector -- <id>`, e.g. when the creator has left; it can't log in, so there is no HTTP path for it.

### `GET /api/connectors/:id/versions?limit=50&beforeVersion=` → `{ items, nextBeforeVersion }`

Newest first. Each item:

```jsonc
{
  "version": 3, "parentVersion": 2, "changeKind": "update",  // create | update | restore | import
  "restoredFromVersion": null, "changedFields": ["name", "endpoint"], "changeNote": "EU rollout",
  "summary": "Updated name and endpoint",
  "configHash": "sha256 hex", "createdBy": { "id": 2, "username": "priya" }, "createdAt": "…",
  "archived": false, "archivedAt": null,
  "downloadCount": 1   // live for active versions; frozen at archive time for archived ones
}
```

### `GET /api/connectors/:id/versions/:version`

Returns `200` with `{ …version, config: { name, description, connectorType, endpoint, parameters } }`; secret values are `null` in the snapshot.

If the version is archived, it returns `410 { code: "version_archived", version: {…metadata, downloadCount} }`.

### `POST /api/connectors/:id/versions/:version/restore` → `200 ConnectorDetail`

Body: `{ expectedVersion, changeNote? }`. It writes version N's config back as a **new** version (revert-style); current secret values are kept.

Errors: `409` (stale), `404` (unknown version), `410` (archived).

### `GET /api/connectors/:id/activity?limit=50&before=<ISO>` → `{ items, nextBefore }`

A merged timeline, newest first:

```jsonc
{ "kind": "version", "at": "…", "user": "priya", "action": "Updated endpoint", "version": 2,
  "changeKind": "update", "changedFields": ["endpoint"], "changeNote": null, "archived": false }
{ "kind": "event", "at": "…", "user": "bob", "action": "Rotated secret \"api_key\"", "version": null }
```

### `POST /api/connectors/import` → `{ imported: [{importKey, id}], skipped: [{importKey, id}] }`

Body: `{ connectors: LegacyApp[] }`, 1–500 items, up to 5 MB. Each `LegacyApp` is the old localStorage or exported `connector.json` shape: `{ id, name?, description?, connectorType? (label or slug), endpoint?, parameters? }`.

- **Idempotent:** the legacy `id` becomes the connector's `import_key`, so re-importing skips it.
- **Versioning:** first versions are `changeKind: "import"`.
- **Secrets:** values are encrypted.
- **Not imported:** the old activity logs, which reference users that may not exist.

### `GET /api/connectors/:id/package` → preview (not counted)

```jsonc
{
  "version": 8, "savedAt": "…", "savedBy": "priya",
  "rootFolder": "shopify-orders", "filename": "shopify-orders-v8.zip",
  "files": [{ "path": "connector.json", "kind": "manifest", "size": 998 }, …, { "path": "scripts/fetch.py", "kind": "python", "size": 786 }],
  "totalSize": 3555, "zipSize": 2760,
  "status": "draft",
  "warnings": [{ "code": "required_missing", "detail": "api_key" }],   // endpoint | required_missing | blank_keys | duplicate_keys
  "secretKeys": ["api_key"]
}
```

### `GET /api/connectors/:id/download.zip` and `download.json`

**What's packaged.** The package is the connector's **current version**, read from its immutable snapshot. It's deterministic: file times are the version's save time, so the same version always produces byte-identical files. `X-Connector-Version` carries the version number.

```
shopify-orders/
  connector.json           manifest: schemaVersion, id, name, type, endpoint, version, configHash,
                           savedAt/savedBy, parameters (secrets: "value": null, "secret": true),
                           scripts (paths)
  parameters.schema.json   JSON Schema (2020-12) keyed by env var name
  .env.example             one line per parameter; secrets blank
  README.md                setup, how to run each script, parameter table (omit with ?readme=false)
  scripts/<file>           each connector script
```

**How recording works.** The body is streamed without `Content-Length`. After it has been flushed to the connection, the server records the download (`connector_downloads` + a `Downloaded ZIP (version N)` activity event) and only then ends the response. So:

- a client that disconnects mid-transfer isn't counted;
- a finished download is already in the metrics when the browser sees it.

`Content-Disposition` is exposed via CORS so the browser can read the file name.

### `GET /api/connectors/:id/metrics/downloads?range=7d|30d|90d|all&tz=Europe/Berlin`

```jsonc
{
  "range": "30d", "timeZone": "Europe/Berlin", "currentVersion": 8,
  "total": 128, "previousTotal": 108,          // previousTotal is null for "all"
  "uniqueUsers": 14,
  "onLatestVersion": 0.27,                      // share of the window's downloads that were the current version
  "lastDownload": { "at": "…", "user": "priya", "version": 8, "format": "zip" },
  "daily": [{ "date": "2026-11-02", "count": 3 }, …],   // zero-filled calendar days in tz
  "byVersion": [{ "version": 8, "count": 34, "archived": false }, …],
  "byFormat": { "zip": 120, "json": 8 },
  "topUsers": [{ "username": "priya", "count": 31 }, …]  // top 5
}
```

- **Windows:** calendar days in `tz` (validated against Postgres's zone list). `30d` means today plus the 29 days before. `all` caps the daily series at 366 days.
- **Errors:** an unknown `tz` or `range` is a `400`.

### `GET /api/metrics/downloads?range=&tz=` (workspace)

Returns `total`, `previousTotal`, `uniqueUsers`, `connectorsDownloaded`, `liveConnectors` and `medianPerConnector`. It also returns:

- `daily` and `previousDaily`: aligned series;
- `topConnectors[10]`: `{ id, name, connectorType, status, downloads, uniqueUsers }`;
- `neverDownloaded`: `{ total, items[10] }`.

Only **live** (non-deleted) connectors count, so the sum of per-connector totals equals the workspace total.

## Operational scripts (server)

| Command | What it does |
|---|---|
| `npm run db:migrate` | Apply migrations |
| `npm run db:archive-versions` | Run retention now, as `system_default` (also runs hourly in the API process) |
| `npm run db:purge-connector -- <id>` | Purge a connector as `system_default` |

## Configuration (server/.env)

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | ✓ | Postgres connection string |
| `JWT_SECRET` | ✓ | Signs login tokens |
| `SECRETS_KEY` | ✓ | 32 bytes, base64 or hex. Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Changing it makes existing secrets undecryptable (rotation tooling is future work). |
| `CORS_ORIGIN` | | Comma-separated origins. Default `http://localhost:5173`. |
| `VERSION_RETENTION_DAYS` | | 1–14, default **7** |
| `PORT` | | Default 4000 |

The server validates all of these at startup and refuses to start on a bad value.
