# Feed Connector App Builder: milestone plan

**Scope requested:**
1. View the listing and create feed connectors.
2. Improve the UX.
3. Database support for connectors.
4. Download a connector as a ZIP.
5. Download metrics.

**Companion material:**
- Design mocks: [`mocks/mocks.html`](mocks/mocks.html), with PNGs in [`mocks/png/`](mocks/png/).
- Screenshots of today's UI: [`current-ui/`](current-ui/).

---

## 1. Summary

- **Build the database layer first, not last.** Today only login uses the backend. Connectors live in each browser's `localStorage`. Listing, ZIP download and download metrics all need shared, server-side data. If the listing and create features are built on `localStorage` first, they get built twice.
- **Six milestones (M0–M5), about 6 calendar weeks with 2 engineers** (one backend-leaning, one frontend-leaning), or about 8 weeks with 1. Backend (M1) and UX foundation (M2) run in parallel. Every milestone ends with something that can be demoed.
- **Start recording download events in M4**, when the ZIP ships, even though the metrics screens come in M5. That way the M5 screens launch with real history instead of empty charts.
- **There's a current security bug to fix in M0:** the JSON download includes `secret` parameter values in plaintext. The new ZIP never contains secret values (decision D4).

```
            ┌──────────────── M1 Database + Connectors API (backend) ─────────────┐
M0 ─────────┤                                                                     ├── M3 Listing & Create ── M4 ZIP download ── M5 Download metrics
 decisions, └──────────────── M2 UX foundation & refresh (frontend) ──────────────┘    on real data          (+ starts recording    (screens over the
 hotfix,                                                                                                       download events)       recorded events)
 mock sign-off
```

---

## 2. Where the app is today

I read all of `src/` and `server/`, ran the unit suite (**22 files, 118 tests, all passing**), and took screenshots of every screen (`current-ui/`).

| # | Finding | Evidence | Impact on this plan |
|---|---|---|---|
| F1 | Connectors, parameters and the activity log are **browser-local** | `src/storage.ts`, `AppsContext.tsx`, README's “what's real” table | Users can't share connectors. Cross-user download metrics can't exist. This is why the DB work comes first. |
| F2 | Backend is **auth only**, with no auth middleware for other routes | `server/src/routes/auth.ts`: `/me` checks the JWT inline | M1 needs a reusable `requireAuth` middleware. |
| F3 | **Secret values are exported in plaintext** | `AppDetailPage.handleDownload` → `downloadJSON(..., app)`; Dashboard “Export JSON” dumps `apps` | M0 hotfix. The ZIP design excludes secrets. |
| F4 | “Last edited by” **comes from the client** | `AppsContext.currentUser()` reads the `localStorage` session | The server must stamp the user from the JWT (M1). |
| F5 | **The server has no tests** | `server/` has no test script | M1 adds a Vitest + supertest suite against Docker Postgres. |
| F6 | `cors()` allows **any origin** | `server/src/index.ts` | Restrict it with `CORS_ORIGIN` once real data is served (M1). |
| F7 | **Mobile layout breaks** at 390 px: the nav overflows and the table clips | `current-ui/cur_dashboard_mobile.png` | M2 |
| F8 | **Hardcoded English** despite full i18n elsewhere | `ui/Table.tsx` “⚙ Columns”, `App.tsx` “Loading analytics…” | M2 |
| F9 | Delete uses native `confirm()`, and the bare `×` sits next to a clickable row | `DashboardPage.handleDeleteApp` | M2 (ConfirmDialog, row menu) |
| F10 | The `notify()` + `setTimeout` toast pattern is **copied into 3 pages**, with no `aria-live` | Dashboard, AppDetail, Analytics | M2 (`ToastProvider`) |
| F11 | Autosave on every keystroke, **with no save status** | `AppEditor` `onChange` → `updateField` | ~~Debounce plus an indicator~~ → **replaced by manual save** (review 1), done in M2 |
| F12 | “+ New App” **creates instantly** with a placeholder name | `createApp()` → “New Feed Connector N” | Replaced by the create modal (M3). |
| F13 | E2E specs select elements by **visible English labels** | `e2e/app-crud.spec.ts` (`'+ New App'`, `'✨ Apply REST API Preset'`) | UX copy changes will break E2E, so budget time to update it in M2/M3. |

Worth keeping: the shared `src/ui` library, Drizzle migrations, Zod validation with `code`-based i18n errors, the lazy-loaded charts with a validated palette, and a good test culture. The plan builds on all of these.

---

## 3. Decisions needed

Each decision has a recommended default, so work can start even if a question is still open.

| ID | Question | Recommendation | Why |
|---|---|---|---|
| **D1** | Are connectors **shared across the workspace** or private to each user? | **Shared**: every signed-in user sees every connector, and `created_by` is recorded | Matches the current “Last edited by” multi-user semantics. Workspace-wide metrics only make sense with sharing. Roles and permissions can come later without schema churn. |
| **D2** | What happens to connectors already in users' browsers? | A **one-time import banner** (Mock 07). The local copy is renamed, not deleted. | Avoids silent data loss, and rollback stays possible. |
| **D3** | How are secret parameter values stored server-side? | **Encrypted at rest** (AES-256-GCM, `SECRETS_KEY` env var), **write-only** in the API (it returns `hasValue`, never the value) | Moving plaintext secrets from `localStorage` into Postgres would widen exposure. |
| **D4** | Can the ZIP include secret values? | **Never, in v1.** Secrets become empty placeholders in `.env.example`. | A ZIP gets emailed and committed. An opt-in toggle can be added later if a real use case appears. |
| **D5** | What counts as a “download”? | **Each completed, authenticated package response.** No dedupe window. “Unique downloaders” is reported separately. `connector.json` exports are recorded too, with `format='json'`. | Simple, auditable, and hard to game without also moving the unique-user number. |
| **D6** | Delete semantics? | **Soft delete** (`deleted_at`) | Keeps download history and analytics intact after a delete. Hard purge can be an admin job. |

---

### Decision log

| Date | Decision | Effect |
|---|---|---|
| Review 0 | Start M1 with database design, with **DB-level versioning** | `connector_versions` and deferred capture triggers ([`DB_SCHEMA.md`](DB_SCHEMA.md)) |
| Review 1 | **Manual save**, with a prompt when leaving with unsaved changes; no autosave | One Save = one version. Implemented in M2 (Save/Discard, ⌘/Ctrl+S, leave dialog, `beforeunload`). |
| Review 1 | **Version retention: env-controlled, 7 days** | `VERSION_RETENTION_DAYS` (default 7); hourly job; head version always kept |
| Review 1 | **Only the creator can purge history** | `purge_connector()` enforces it (`AB005`) |
| Review 1 | **System user `system_default`** for maintenance scripts | Seeded by migration 0004; can't log in |
| Review 2 | Retention **7 days recommended, 14 maximum** | Enforced in the app config and in the DB function |
| Review 2 | Expired versions become **archived entries that keep their download count** | Archive-in-place (migrations 0005/0006); Versions tab shows *Archived · N downloads* |
| Review 2 | **`system_default` may purge** as well as the creator | `purge_connector()`; `npm run db:purge-connector` |
| Review 2 | Logout with unsaved edits prompts; secret rotations go to the activity log (not versions) | Logout goes through the leave guard; `Rotated secret "key"` events |
| Review 2 | Finish the M1 endpoints before M3, then proceed | M1 API done, then M3 done |
| Review 3 | **M4 adds scripts:** a CodeMirror editor for Python or JavaScript files per connector, downloadable | Versioned `connector_scripts` (migrations 0007/0008); Scripts tab; files packaged under `scripts/` in the ZIP and downloadable individually |
| Review 3 | Proceed with the remaining planned work | M4 (ZIP) and M5 (download metrics) done |

D1–D6 above use the recommended defaults; none have been overridden.

## 4. Milestones

Estimates are in engineer-days and include tests, i18n (en + es) and docs. **Definition of done for every milestone:** unit and integration tests pass, E2E covers the happy path, en and es strings exist, an axe accessibility scan is clean on the touched pages, the README is updated, and the feature is demoable.

### M0: Alignment, hotfix, design sign-off (2–3 days, both engineers)

- Confirm D1–D6 and get sign-off on Mocks 01–09.
- **Hotfix F3:** strip `secret` values from the detail-page JSON download and the bulk “Export JSON”. Add a regression test asserting that exported JSON never contains a secret value.
- Add CI (GitHub Actions): `typecheck`, `vitest`, and a server build. E2E runs nightly, because it needs Docker.
- Create the backlog tickets from this document.

**Exit:** decisions recorded, mocks approved, hotfix merged, CI green.

### M1: Database and Connectors API (backend, 6–8 days, in parallel with M2)

> **Status: done.** The database layer (versioning, retention archiving, purge policies, `system_default`) and the **API** are complete. See [`API.md`](API.md) and [`DB_SCHEMA.md`](DB_SCHEMA.md). Delivered: `requireAuth` (which also rejects system accounts), connector CRUD with manual save and `expectedVersion` conflicts, versions/restore, activity timeline, idempotent import, analytics dataset, AES-256-GCM write-only secrets (`SECRETS_KEY`), `CORS_ORIGIN`, `{ code, error }` errors, and fail-fast config validation. 94 server tests run against real Postgres.
>
> Differences from the plan below:
> - **One `PUT /api/connectors/:id` replaces `PATCH` + `PUT …/parameters`**, because manual save sends the whole config: one request, one transaction, one version.
> - **Version endpoints were added**: list, snapshot, restore.
> - **`GET /api/analytics/dataset` was added** to feed the existing client-side charts.

**Goal:** connectors, parameters and activity persist in Postgres behind an authenticated API. The frontend doesn't change yet.

- Drizzle schema and migration `0001`: `connectors`, `connector_parameters`, `activity_events`, `connector_downloads` (§5.1). The downloads table is created now so M4 only adds writes.
- `requireAuth` middleware (sets `req.user` from the JWT, returns 401 otherwise). Refactor `/me` to use it.
- Routes (§5.2): list (search, type, status, sort, pagination), get, create (with `applyPreset`), patch (optimistic concurrency via `expectedUpdatedAt` → `409`), replace-parameters, soft delete, activity (cursor-paginated), and bulk import.
- **The server writes activity**, deriving “Updated name” and similar from the PATCH diff. ~~Collapse repeated autosave edits~~: with manual save, each Save is already one version with `changed_fields`, so no collapsing is needed.
- The `status` (Ready/Draft) rule lives in one server function and is exposed on every connector payload. The rule: endpoint set, every required parameter has a value, and no duplicate keys.
- Secret encryption helper (`lib/crypto.ts`), with a key-rotation note in the README.
- Zod schemas for every body and query, and error `code`s mapped to i18n keys, the same pattern as auth.
- `CORS_ORIGIN` env var (F6). Request logging.
- **Server test suite:** Vitest + supertest against Docker Postgres, covering auth-required, validation, concurrency 409, status rule, secret write-only, and soft delete.

**Exit:** the API is fully covered by tests, and running the Postman/HTTPie script against `docker compose` exercises every endpoint.

### M2: UX foundation and refresh (frontend, 6–8 days, in parallel with M1)

> **Status: done** (still on localStorage, as planned). Screenshots are in [`m2-ui/`](m2-ui/). Everything below shipped, with these differences:
> - **Manual save replaced autosave** (review 1): edits form a draft, and Save/Discard, Ctrl/⌘+S, a 3-way leave dialog (keep editing / discard / save and leave) and the browser's `beforeunload` prompt protect it. One Save writes one activity entry summarizing the changed fields, mirroring one DB version. Download is disabled while there are unsaved changes, so a download is always a saved state.
> - **Primitives built now:** `Modal`, `ConfirmDialog`, `ToastProvider`/`useToast`, `Menu` (portalled, so tables can't clip it), `Tabs`, `EmptyState`, plus `Badge` status dots and `Input` error/hint messages. **Deferred to the milestone that first uses them:** `SegmentedControl` and `StatTile` (M5), `SplitButton` (M4), `Skeleton` (M3). The `SaveIndicator` became the header's save bar.
> - **Also done:** the M0 secret-leak hotfix (`redactSecrets()` on every JSON export, with tests), a client mirror of the DB Ready/Draft rule (`lib/readiness.ts`, tested with the same cases as the DB), status badges with the reason on the list, and inline validation.
> - **Data router:** `main.tsx` now uses `createBrowserRouter`, which `useBlocker` needs for the leave prompt. Cost: +18 kB gzip on the main bundle.
> - **Tests:** 194 unit tests (from 118); the E2E suite was updated and extended to 16 tests, including the native `beforeunload` prompt, secret-free downloads and a 390px phone run.

**Goal:** the shared UI pieces every later milestone needs, plus fixes for today's UX problems, done while the API is being built.

- New `src/ui` primitives (Mock 09): `Modal`, `ConfirmDialog`, `ToastProvider`/`useToast`, `Tabs`, `SegmentedControl`, `Menu`, `SplitButton`, `EmptyState`, `Skeleton`, `StatTile`, `SaveIndicator`. Each gets its own tests, following the existing `ui/__tests__` pattern.
- New tokens: `--success`, `--warning`, `--panel-hover`.
- **Responsive shell (Mock 08):** the nav collapses below 720 px, and `Table` gets `mobile="cards"`.
- Restructure the detail page into a header, tabs (Configuration / Downloads / Activity) and a sidebar with the readiness checklist (Mock 03). The Downloads tab is hidden until M5.
- Fix F8, F9 and F10. Replace the dashboard `×` with a row menu. Add focus rings, a modal focus trap and icon-button `aria-label`s.
- Rename the user-facing “App” to “Connector” in en and es. Routes become `/connectors/:id`, with a redirect from `/apps/:id`.
- Update the E2E selectors to role + accessible name, or `data-testid` where a label is volatile (F13).

Everything still runs on `localStorage`, so M2 can ship on its own.

**Exit:** Mocks 03, 08 and 09 are implemented against local data, the mobile layout is usable, and unit and E2E tests are green.

### M3: Listing and create on real data (both engineers, 5–7 days; needs M1 + M2)

> **Status: done.** Screenshots are in [`m3-ui/`](m3-ui/). The frontend now runs entirely on the API via **TanStack Query**; `AppsContext` is gone, and localStorage is only read once, for migration. Delivered:
> - a server-searched/filtered/sorted/paginated list with URL state, facet chips, and loading/error/empty/no-match states;
> - the Mock 02 create dialog;
> - manual save with `expectedVersion` and a conflict banner (“Reload latest”), with write-only secret fields;
> - a **Versions tab** with restore and archived entries with their download counts;
> - an Activity tab (merged timeline);
> - the Mock 07 migration banner (idempotent import; the local copy is renamed, not deleted);
> - logout guarded by the unsaved-changes prompt; a 401 from the API signs out; the query cache is cleared on logout;
> - the editor and analytics are lazy-loaded, so the main bundle stays at about 153 kB gzip.
>
> Not built: the migration banner's “Review…” step. The import is all-or-nothing and idempotent, and the originals are kept under `app-builder:apps:migrated`.
>
> Tests: 215 frontend tests (an in-memory fake of the API contract) and **18 end-to-end tests against the real API + Postgres**, including two users hitting a save conflict, a migration import, a version restore, and a 390px phone. The end-to-end run found a real bug: the create dialog couldn't scroll on phones. It's fixed.

**Goal:** requested features 1 and 3 reach users. The listing and the create flow are backed by Postgres and shared across users.

- `src/api/` client: a typed `fetch` wrapper that adds the bearer token, handles `401` by logging out, and maps error `code`s to i18n.
- **Data layer:** add TanStack Query for caching, retries, optimistic updates and background refetch. The alternative is hand-rolling this in `AppsContext`. The switch is controlled by a `VITE_DATA_SOURCE=local|api` flag during rollout, and `AppsContext` plus `storage.ts` are deleted at the end of M3.
- **Listing (Mock 01):** server-side search, filter, sort and pagination, with state in the URL. The stat strip shows total and ready counts here; the download tiles arrive in M5. Status badges, row menu with Duplicate. Empty and no-results states (Mock 07).
- **Create (Mock 02):** modal with type cards and a preset opt-in, sent as one `POST`, then navigate to the new connector.
- **Editing:** the M2 Save button sends one `PATCH` (or `PATCH` + `PUT …/parameters` in one transaction) carrying `expectedVersion`. On `409`, show a conflict banner (“priya saved a newer version. Reload.”) without losing the draft. Secret fields show “Set” and a Replace action.
- **Migration (D2, Mock 07):** banner → `POST /api/connectors/import`. This is idempotent: the local `id` is sent as `importKey`, so a retry can't create duplicates. Afterwards `app-builder:apps` is renamed to `app-builder:apps:migrated`. The existing Import JSON feature moves to the same endpoint.
- **Analytics:** the existing 10 charts stay as pure functions in `lib/analytics.ts`, now fed from `GET /api/connectors?include=parameters,activity`. That's fine at workspace scale; moving it to server-side aggregates is noted as future work.
- Update the README architecture section: apps are no longer client-only.

**Exit:** two users in two browsers see and edit the same connectors. Migration has been tested with real exported data. E2E covers create → edit → list → search → delete.

### M4: Download as ZIP (4–5 days; needs M3)

> **Status: done, plus the review-3 scripts feature.** Screenshots are in [`m4-ui/`](m4-ui/).
>
> **Scripts:**
> - The Scripts tab has a **CodeMirror 6** editor for Python and JavaScript: syntax highlighting, line numbers, folding, search, undo, autocompletion, Tab to indent, and Esc then Tab to leave. It's lazy-loaded and styled with the app's tokens.
> - Starter templates read the connector's parameters from the same environment variables as `.env.example`. Both templates are verified by `py_compile` and `node --check` in tests.
> - File names follow the safe-name rule, and the language follows the extension.
> - Limits: 10 scripts per connector, 64 KB each. Per-file download is available.
> - Scripts are **versioned configuration**, with DB-level capture, restore and archive; existing connectors' hashes are unchanged.
>
> **ZIP package:**
> - Built server-side from the current version's immutable snapshot and deterministic: `connector.json`, `parameters.schema.json`, `.env.example`, an optional `README.md`, and `scripts/*`.
> - The preview dialog (Mock 04) shows files and sizes, the secrets notice, and a Draft warning.
> - Available from the header split button, whose menu also exports `connector.json`, and from a one-click row action.
> - **Recording:** the download is recorded after the body is flushed and *before* the response ends. Aborted transfers don't count, and a finished download is immediately visible in metrics. This replaced the plan's "record on finish", which the end-to-end tests showed could race the UI's refresh.

**Goal:** requested feature 4.

- `GET /api/connectors/:id/package`: a preview of the file list, sizes, build number and warnings. It does **not** count as a download.
- `GET /api/connectors/:id/download.zip`: the server streams the ZIP using `archiver`. The package spec is in §5.3.
  - **Versioning:** ~~build numbers assigned at download time~~ → the ZIP packages `connectors.current_version`, and the download row references `(connector_id, version)` through a composite FK (see `DB_SCHEMA.md`). File names become `<slug>-v<version>.zip`. Fixed file mtimes make the same version produce byte-identical ZIPs. Archived versions can't be downloaded (`AB007`), but their frozen download counts still feed metrics.
  - **Record a `connector_downloads` row on `res.on('finish')`** (D5), so aborted downloads aren't counted. Also write an activity event: “Downloaded ZIP (build N)”.
- The “Export connector.json” menu item goes through the server too (`format='json'`).
- **Frontend (Mock 04):** split button → preview modal → `fetch` + blob → the existing `triggerDownload`. A plain link can't carry the bearer header; signed URLs aren't needed at KB sizes. Draft connectors get a warning variant. The success toast links to metrics.
- **Tests:** the E2E test unzips the file, asserts its structure, and asserts that no secret value appears anywhere in the archive. A unit test checks that `.env.example` key normalization and collision detection match the readiness rule.

**Exit:** ZIP downloads work from the listing row action and the detail page, and every completed download is recorded.

### M5: Download metrics (5–6 days; needs M4)

> **Status: done.** Screenshots are in [`m5-ui/`](m5-ui/).
> - **Downloads tab (Mock 05):** 7/30/90-day and all-time range; tiles with period-over-period change; a zero-filled daily chart; downloads by version, with archived versions marked and their download counts kept; recent downloads; CSV export.
> - **List (Mock 01):** a Downloads·30d column with sparkline, a “Most downloaded” sort, and a workspace stat strip.
> - **Sidebar:** a downloads summary card.
> - **Analytics → Downloads (Mock 06):** tiles, this period vs. the previous one, top connectors, never downloaded.
> - **Definitions:** all windows are calendar days in the viewer's time zone. Numbers reconcile across the list, the connector tab and the workspace view (verified by a server test).
> - **Bundle:** vendor code is split into cacheable chunks; the editor and charts stay lazy.

**Goal:** requested feature 5.

- `GET /api/connectors/:id/metrics/downloads?range=7d|30d|90d|all&tz=`: totals, previous-period total, unique users, last download, zero-filled daily series (`generate_series`), build breakdown, format breakdown.
- `GET /api/connectors/:id/downloads?cursor=`: raw events for the table and CSV export.
- `GET /api/metrics/downloads?range=&tz=`: workspace totals, daily series plus the previous period, top connectors, and connectors never downloaded.
- The listing API gains `downloads30d` plus a sparkline series, and the list can be sorted by downloads.
- **Frontend:** the Downloads tab (Mock 05), the sidebar summary card (Mock 03), the listing column and stat tiles (Mock 01), and an Analytics → Downloads tab (Mock 06). Charts use `recharts` and `charts/palette.ts`.
- The metric definitions in §5.4 are published in the README so everyone reads the numbers the same way.

**Exit:** the numbers reconcile: the listing's 30-day count equals the Downloads tab total, and the sum of connector totals equals the workspace total. Verified by an integration test with seeded events.

### Timeline (2 engineers)

| Week | Backend-leaning | Frontend-leaning |
|---|---|---|
| 1 | M0 → M1 schema, middleware, CRUD | M0 → M2 primitives, tokens |
| 2 | M1 list/filter, import, activity, tests | M2 detail restructure, responsive, a11y, E2E selectors |
| 3 | M3 API hardening, migration endpoint | M3 API client, listing, create modal |
| 4 | M3 finish; M4 package and ZIP endpoints | M3 save/conflicts, migration banner |
| 5 | M4 download recording; M5 metrics endpoints | M4 download modal; M5 Downloads tab |
| 6 | M5 workspace metrics, reconciliation tests | M5 listing column, Analytics tab; release polish |

Total is about 30–40 engineer-days. The largest uncertainty is M3: save conflicts and migration are where surprises tend to turn up.

---

## 5. Technical design

### 5.1 Data model (Drizzle / Postgres)

> **Superseded by [`DB_SCHEMA.md`](DB_SCHEMA.md).** That's the implemented M1 schema, which adds DB-level versioning (`connector_versions`) and replaces the “build number” idea with real versions. The sketch below is kept for history.

```sql
-- enums
connector_type  : 'REST API' | 'RSS / Atom' | 'Webhook' | 'CSV / File' | 'Custom'
parameter_type  : 'string' | 'number' | 'boolean' | 'secret'

connectors
  id            uuid pk default gen_random_uuid()
  name          varchar(120) not null
  description   text not null default ''
  connector_type connector_type not null
  endpoint      text not null default ''
  created_by    integer not null references users(id)
  updated_by    integer not null references users(id)
  created_at    timestamptz not null default now()
  updated_at    timestamptz not null default now()
  deleted_at    timestamptz                        -- D6 soft delete
  import_key    varchar(64) unique                 -- idempotent localStorage migration
  index (updated_at desc) where deleted_at is null
  index gin (to_tsvector('simple', name || ' ' || description || ' ' || endpoint))  -- search

connector_parameters
  id            uuid pk
  connector_id  uuid not null references connectors(id) on delete cascade
  position      integer not null
  key           varchar(128) not null              -- not unique at DB level: the editor allows
                                                   -- blank/duplicate rows mid-edit; the readiness rule flags them
  value         text not null default ''           -- for type='secret': AES-256-GCM ciphertext (D3)
  type          parameter_type not null
  required      boolean not null default false
  index (connector_id, position)

activity_events
  id            uuid pk
  connector_id  uuid not null references connectors(id)
  user_id       integer not null references users(id)   -- from the JWT, never the client (F4)
  action        text not null                            -- English, as today (audit-log semantics)
  created_at    timestamptz not null default now()
  index (connector_id, created_at desc)

connector_downloads
  id            bigserial pk
  connector_id  uuid not null references connectors(id)
  user_id       integer not null references users(id)
  format        varchar(8) not null                      -- 'zip' | 'json'
  build         integer not null
  config_hash   char(64) not null
  size_bytes    integer not null
  created_at    timestamptz not null default now()
  index (connector_id, created_at)
  index (created_at)
```

No IP addresses or user agents are stored, since they aren't needed for the requested metrics. At current scale the metrics queries run against the raw events table. If it grows past a few million rows, add a daily rollup table.

### 5.2 API contract (all routes need `Authorization: Bearer`)

| Method | Path | Notes |
|---|---|---|
| GET | `/api/connectors?search=&type=&status=&sort=updated_desc\|name_asc\|downloads_desc&page=&pageSize=` | `{ items: ConnectorSummary[], total, counts: { byType, byStatus } }`. The counts feed the filter chips. |
| POST | `/api/connectors` | `{ name, connectorType, endpoint?, description?, applyPreset? }` → `201 Connector` |
| GET | `/api/connectors/:id` | Full connector. Secret params come back as `{ value: null, hasValue: true }`. |
| PATCH | `/api/connectors/:id` | `{ ...fields, expectedUpdatedAt }` → `200` or `409 { code: 'conflict', current }` |
| PUT | `/api/connectors/:id/parameters` | Replaces the ordered list in one transaction. For secrets, `value: undefined` keeps the stored value. Matches the existing `setParameters` shape. |
| DELETE | `/api/connectors/:id` | Soft delete → `204` |
| GET | `/api/connectors/:id/activity?cursor=` | Cursor-paginated |
| POST | `/api/connectors/import` | `{ connectors: LegacyApp[] \| ConnectorJson[] }`, idempotent via `importKey` |
| GET | `/api/connectors/:id/package` | Preview: files, sizes, `build`, `warnings[]`. Not counted. |
| GET | `/api/connectors/:id/download.zip` | Streams the ZIP and records the event on finish |
| GET | `/api/connectors/:id/download.json` | `connector.json` only; records `format='json'` |
| GET | `/api/connectors/:id/metrics/downloads?range=&tz=` | See §5.4 |
| GET | `/api/connectors/:id/downloads?cursor=&format=csv?` | Raw events |
| GET | `/api/metrics/downloads?range=&tz=` | Workspace metrics |

Errors use the existing shape `{ code, error }`. The new codes are `not_found`, `conflict`, `validation_error` and `unauthorized`.

### 5.3 ZIP package spec (`<slug>-b<build>.zip`)

```
shopify-orders/
  connector.json           manifest (schemaVersion 1), re-importable via POST /api/connectors/import
  parameters.schema.json   JSON Schema (draft 2020-12) generated from parameter types and required flags
  .env.example             KEY=value per parameter; secrets left empty with a comment
  README.md                generated: description, endpoint, parameter table, setup steps (optional, on by default)
```

```jsonc
// connector.json
{
  "schemaVersion": 1,
  "id": "6c1f0e0a-…", "name": "Shopify Orders", "description": "Orders & fulfilment events",
  "connectorType": "REST API", "endpoint": "https://api.shop.com/orders",
  "build": 8, "configHash": "sha256:3f9a…", "exportedAt": "2026-11-30T13:42:00Z", "exportedBy": "priya",
  "parameters": [
    { "key": "base_url",   "type": "string", "required": true,  "value": "https://api.shop.com" },
    { "key": "api_key",    "type": "secret", "required": true,  "value": null, "secret": true },
    { "key": "timeout_ms", "type": "number", "required": false, "value": "30000" }
  ]
}
```

```dotenv
# Shopify Orders — generated by App Builder (build 8)
BASE_URL=https://api.shop.com
# secret: set this in your environment, never commit it
API_KEY=
TIMEOUT_MS=30000
```

Env var names are the key in upper case with non-alphanumeric characters replaced by `_`. Two keys that normalize to the same name fail the readiness rule's “no duplicate keys” check.

### 5.4 Metric glossary (as implemented in M5)

| Metric | Definition |
|---|---|
| Downloads | Count of `connector_downloads` rows in the window: completed, authenticated package responses (ZIP + `connector.json`) |
| Window | **Calendar days in the viewer's time zone** (`tz`): `30d` = today + the 29 days before; `all` = no lower bound (daily series capped at 366 days) |
| Δ vs previous | The same count over the equal-length window immediately before; shown as a % change (or “+N” when the previous window was 0) |
| Unique downloaders | `count(distinct user_id)` in the window |
| Last downloaded | `max(created_at)` with that row's user and version. Ignores the window. |
| On the current version | Share of the window's downloads whose `version` equals the connector's current version |
| By version | Downloads per version in the window; versions archived by retention keep their frozen count and are marked *Archived* |
| Daily series | `(created_at AT TIME ZONE tz)::date` buckets, zero-filled with `generate_series` |
| Connectors downloaded | Distinct live connectors with ≥ 1 download in the window |
| Never downloaded | Live connectors with no downloads at all |
| Workspace totals | Only **live** (non-deleted) connectors count, so per-connector totals sum to the workspace total |

### 5.5 Security checklist

- The JWT is verified on every `/api/connectors*` and `/api/metrics*` route.
- All IDs are UUIDs. Soft-deleted connectors return `404`.
- Secrets are encrypted at rest and write-only over the API. They never appear in ZIP, JSON, CSV or logs, and a test asserts that.
- `CORS_ORIGIN` is restricted. Request body size is limited (`express.json({ limit: '256kb' })`) because import accepts arrays.
- Optional: a per-user rate limit on `download.*` (e.g. 30/min) to blunt metric inflation by scripts.
- Known and accepted for now: the JWT is stored in `localStorage` (existing design). Moving it to httpOnly cookies is a separate hardening task.

---

## 6. Testing strategy

| Layer | What's added |
|---|---|
| Server unit/integration (new, M1) | Vitest + supertest on Docker Postgres: every route, 401/400/404/409, status rule, secret write-only, import idempotency, soft delete |
| Frontend unit (existing pattern) | Each new `ui` primitive, API client error mapping, save and conflict handling, migration banner logic |
| E2E (Playwright, existing harness) | M2: updated selectors + mobile viewport project. M3: two browser contexts as two users see shared edits; migration. M4: unzip and assert contents and no secrets. M5: download → metrics increment and reconcile. |
| Accessibility | `@axe-core/playwright` on listing, detail, modals and analytics |

---

## 7. Risks

| Risk | Mitigation |
|---|---|
| Data loss during localStorage migration | Local copy renamed rather than deleted; idempotent `importKey`; “Review…” step; tested with real exports |
| Concurrent edits overwrite each other | `expectedUpdatedAt` → 409 → conflict UI; parameters replaced atomically |
| Secret leakage regression | Single serializer for all exports; a test greps every artifact for seeded secret values |
| Metric inflation or ambiguity | Published glossary (D5); count only on `finish`; unique users as the robust metric; optional rate limit |
| UX scope creep | M2 limited to what Mocks 03/08/09 show; extra polish goes in a backlog |
| E2E breakage from copy changes | Role-based selectors, migrated in M2 before the larger changes |
| Analytics fed from the full connector list gets slow at scale | Fine for hundreds of connectors; server aggregates listed as follow-up |

---

## 8. Mock index

> Mocks 04 and 05 said “build N”; the implementation uses versions (“version N”, `<slug>-vN.zip`). Mocks 03 and 09 show an **autosave** indicator (“All changes saved”, “Saving…”). That's superseded by manual save (review 1); see the implemented screens in [`m2-ui/`](m2-ui/) (04: unsaved changes, 05: leave prompt). Mocks 04/05 say “build N”, which becomes “version N” in M4.

| Mock | Screen | Milestone |
|---|---|---|
| [01](mocks/png/01-listing.png) | Connector listing: search, filters, status, downloads column, row actions | M3 (+M5 columns) |
| [02](mocks/png/02-create-connector.png) | Create connector modal | M3 |
| [03](mocks/png/03-detail-configuration.png) | Detail: tabs, save status, readiness, write-only secrets | M2 layout / M3 data |
| [04](mocks/png/04-download-zip.png) | ZIP download preview, Draft warning, success toast | M4 |
| [05](mocks/png/05-download-metrics.png) | Per-connector download metrics | M5 |
| [06](mocks/png/06-analytics-downloads.png) | Workspace download analytics | M5 |
| [07](mocks/png/07-first-run-migration.png) | localStorage migration banner + empty state | M3 |
| [08](mocks/png/08-mobile.png) | 390 px listing and detail | M2 |
| [09](mocks/png/09-ui-kit.png) | New UI primitives and states | M2 |

The mocks are plain HTML/CSS using the app's existing tokens. To edit them, change `mocks/frames/*.html`, then run `python3 build.py` (rebuilds `mocks.html`) and `python3 shoot.py` (re-exports PNGs; needs Python Playwright).
