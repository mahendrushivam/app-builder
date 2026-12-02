# App Builder — Feed Connectors

An app builder for creating and configuring **feed connectors**, shared by a
team. The React frontend talks to a real API (Express + Drizzle ORM +
Postgres, validated with Zod). **Every save of a connector is an immutable,
database-enforced version.** See [Architecture](#architecture) and the docs in
[`docs/feed-connector-plan/`](docs/feed-connector-plan/):
[plan](docs/feed-connector-plan/PLAN.md),
[API](docs/feed-connector-plan/API.md),
[DB schema](docs/feed-connector-plan/DB_SCHEMA.md).

## Features

- **Login** — a real account system backed by Postgres (see
  [Backend / Login API](#backend--login-api) below): register, log in, and
  stay signed in across reloads via a JWT stored in `localStorage`.
- **Connector list** (`/`) — every connector in the workspace (shared by all
  users), with **server-side search, type/status filters with counts, sorting
  and pagination** (state kept in the URL), in a table (name, type,
  **Ready/Draft status with the reason**, endpoint, parameter count, last
  updated and by whom), with **per-user column show/hide** (see
  [Table column customization](#table-column-customization)), a row menu
  (open, export, delete with a confirm dialog), and an empty state. Rows
  are keyboard-reachable, and on phones they stack into cards.
- **Connector detail page** (`/connectors/:id`, old `/apps/:id` links
  redirect) — header with type and status, a **Configuration** tab (general
  fields, parameters, a live **readiness checklist**, recent activity) and
  an **Activity** tab.
- **Create dialog** — name, connector type cards, optional endpoint, and the
  type's recommended parameters in one step.
- **Manual save with versioning** — edits form a draft: **Save changes** (or
  Ctrl/⌘+S) stores it as a new **version**, and **Discard** drops it. If
  someone else saved first, you get a conflict banner instead of silently
  overwriting their work. Leaving the page or logging out with unsaved
  changes asks whether to keep editing, discard, or save and leave; closing
  or reloading the tab triggers the browser's own prompt.
- **Versions tab** — every saved version with author, change summary, note
  and download count; **restore** any retained version (as a new version).
  Versions older than the retention window (7 days by default, 14 max) are
  **archived**: the entry and its download count stay, and the configuration
  is removed.
- **Scripts (CodeMirror)** — a Scripts tab on each connector for Python or
  JavaScript files, with syntax highlighting, line numbers, search,
  autocompletion, and Tab to indent (Esc then Tab to leave the editor).
  Starters read the connector's settings from environment variables. Scripts
  are saved and versioned with the connector, shipped in the ZIP under
  `scripts/`, and downloadable one by one. They are stored, never executed.
- **ZIP download** — **⬇ Download ZIP** previews and downloads the current
  version as `<slug>-v<N>.zip`, containing `connector.json`,
  `parameters.schema.json`, `.env.example`, `README.md` and `scripts/`.
  Secret values are never included; Draft connectors get a warning. Every
  completed download is recorded.
- **Download metrics** — a Downloads tab per connector: totals vs. the
  previous period, unique downloaders, the share on the current version, a
  daily chart, downloads per version (archived versions included), recent
  downloads and CSV export. The list adds a 30-day downloads column with a
  sparkline and a "Most downloaded" sort, and Analytics → Downloads shows
  workspace totals, top connectors and never-downloaded connectors.
- **Secrets are write-only** — encrypted at rest, never sent back to the
  browser ("•••••• saved: type to replace"), never exported.
- **One-time migration** — connectors saved in a browser before the database
  existed are offered for import (idempotent), and the local copy is kept
  aside.
- **Parameters** — each app has its own list of key/value parameters, each
  with a type (`string`, `number`, `boolean`, `secret`) and a `required`
  flag, edited in a table with:
  - **Drag-and-drop reordering** (`@dnd-kit`) — grab the ⠿ handle to reorder.
  - **Connector presets** — a per-connector-type "✨ Apply Preset" button
    (e.g. REST API → `base_url`, `api_key`, `timeout_ms`) that adds only the
    fields not already present. See [Parameter presets](#parameter-presets).
- **Activity log** — each save is recorded once, with who saved, when, and
  which fields changed (e.g. "Updated name, endpoint and parameters"), plus
  creation and import. It's shown on the connector's Activity tab and
  summarized as "Last updated … by" on the list.
- **Ready / Draft** — a connector is *Ready* when its endpoint is a full URL,
  every required parameter has a value, and parameter keys are unique and
  non-blank as `.env` names. The same rule exists in the database
  (`connector_overview`) and the browser (`src/lib/readiness.ts`).
- **Analytics** (`/analytics`) — live metrics computed from your apps: stat
  tiles (apps created, parameters configured, activity events logged) plus
  ten chart types covering connector-type mix, growth over time, parameter
  distribution, user activity, and a configuration-completeness funnel. See
  [Analytics](#analytics) below.
- **Export** — download a single connector as `<name>.connector.json`; from
  the list's **Import / Export** menu, export every connector as JSON or as
  CSV; from the analytics page, export the full computed report as JSON.
  **JSON exports never contain secret values**: `secret` parameters keep
  their key and type, but their value is blanked.
- **Import** — load a previously exported JSON file back in to restore or
  duplicate apps.
- **Internationalization** — English and Spanish, switchable from the nav
  bar, covering every page. See [Internationalization](#internationalization).
- **Shared UI component library** (`src/ui/`) — `Button`, `Input`/`TextArea`
  (with accessible error and hint messages), `Select`, `Table` (column
  customization, keyboard rows, mobile cards), `Badge`, `Modal`,
  `ConfirmDialog`, `Menu`, `Tabs`, `EmptyState` and `ToastProvider`/`useToast`
  (one `aria-live` region), used consistently across every page. Keyboard
  focus is always visible, dialogs trap focus and close on Esc, and menus
  and tabs follow the WAI-ARIA patterns.
- **Tested** — unit/integration tests for every component, page, context,
  and utility module, **plus** a Playwright end-to-end suite that drives a
  real browser against the real backend. See [Testing](#testing).

## Architecture

| Area | Frontend | Backend |
|---|---|---|
| Login (register/sign in/session) | `src/auth.ts`, `AuthContext` | `server/src/routes/auth.ts` |
| Connectors, parameters, versions, activity | `src/api/*` (typed client + TanStack Query hooks), pages | `server/src/routes/connectors.ts` → `services/connectors.ts` → Postgres |
| Versioning, retention, purge policies | Versions tab | **In the database**: triggers and functions in `server/drizzle/0002`, `0006` |
| Analytics | `src/lib/analytics.ts` (pure functions) | `GET /api/analytics/dataset` |

`localStorage` now only holds the session token, UI preferences (language,
table columns), and, once, connectors from before the database existed
(see the migration banner).

## Backend

`server/` is a separate Node package:

- **Express** — HTTP routes (`server/src/routes/`), assembled in `server/src/app.ts`
- **Drizzle ORM** (`drizzle-orm` + `postgres`) — schema (`server/src/db/schema.ts`)
  and migrations (`server/drizzle/`, including hand-written versioning SQL)
- **Postgres** — runs via `docker-compose.yml` at the repo root
- **Zod** — request and config validation (`server/src/schemas/`, `server/src/config/`)
- **bcryptjs** / **jsonwebtoken** — password hashing and 7-day JWTs
- **node:crypto** — AES-256-GCM encryption of secret parameter values

The full endpoint reference is in
[`docs/feed-connector-plan/API.md`](docs/feed-connector-plan/API.md). Every
error is `{ code, error }`, and the frontend renders a localized message per
`code` rather than hardcoding server text.

### Running the backend

```bash
# 1. Start Postgres (Docker)
docker compose up -d postgres

# 2. Install and configure the server
cd server
npm install
cp .env.example .env    # defaults match docker-compose.yml; generate your own
                        # SECRETS_KEY for anything beyond local development

# 3. Apply the migrations (safe to re-run)
npm run db:migrate

# 4. Start the API
npm run dev              # http://localhost:4000
```

Server settings (`server/.env`, validated at startup):

| Variable | Notes |
|---|---|
| `DATABASE_URL`, `JWT_SECRET` | Required |
| `SECRETS_KEY` | Required: 32 bytes (base64/hex) encrypting secret values |
| `CORS_ORIGIN` | Allowed browser origins, comma-separated (default `http://localhost:5173`) |
| `VERSION_RETENTION_DAYS` | Days before non-current versions are archived: 1–14, default 7 |

### Running the frontend

```bash
npm install
npm run dev               # http://localhost:5173
```

The frontend calls the API at `VITE_API_URL` (see `.env.example` at the repo
root), defaulting to `http://localhost:4000` if unset.

## Parameter presets

`src/lib/parameterPresets.ts` defines a small set of common fields per
connector type (e.g. REST API → `base_url`, `api_key`, `timeout_ms`; Webhook
→ `callback_url`, `signing_secret`). Clicking **✨ Apply \<Type\> Preset** in
the parameter editor adds only the fields not already present (matched
case-insensitively by key) and logs what was added; the button disables
itself once every preset field for that connector type already exists.
`Custom` has no preset, so the button doesn't render for it.

## Table column customization

`src/ui/Table.tsx` accepts an optional `storageKey` — when set, a **⚙
Columns** control appears above the table letting you show/hide any column
not marked `toggleable: false` (e.g. the dashboard's delete-action column is
always shown). Visibility is persisted to `localStorage` per `storageKey`,
so your choice survives a reload. The dashboard's apps table uses
`storageKey="dashboard-apps"`.

## Analytics

`/analytics` computes everything live from the workspace's connectors
(`GET /api/analytics/dataset` → `src/lib/analytics.ts`); nothing is mocked. It renders ten
distinct chart types, each backed by a real metric:

| # | Chart type | Metric |
|---|---|---|
| 1 | Bar | Apps by connector type |
| 2 | Line | Cumulative apps created over time |
| 3 | Area | Daily activity events |
| 4 | Pie | Parameter type distribution |
| 5 | Radar | Connector completeness by type (has endpoint + ≥1 parameter) |
| 6 | Scatter | Parameters vs. activity events per app |
| 7 | Radial bar | Most active users |
| 8 | Composed (bar + line) | New apps per day vs. cumulative total |
| 9 | Treemap | Apps sized by parameter count, grouped by connector type |
| 10 | Funnel | Configuration funnel: created → has endpoint → has parameters → has a required parameter |

Chart colors follow a fixed, validated categorical order (`src/charts/palette.ts`)
rather than ad hoc or cycled hues, and pie/funnel slices are direct-labeled
rather than relying on color alone. Charting (`recharts`) is lazy-loaded only
on this route so it doesn't add weight to the rest of the app.

## Internationalization

Built with `i18next` + `react-i18next` (`src/i18n/`), with English and
Spanish fully covering every page's chrome — headings, buttons, labels,
placeholders, table columns, toasts, and error messages. Switch languages
from the dropdown in the top nav bar; the choice is persisted to
`localStorage` and restored on reload.

**Deliberate scope limit:** the **activity log's `action` text** (e.g.
`"Updated name"`, `"Reordered parameters"`) is a stored historical record
written in English at the moment of the edit — like a real audit log, it
does **not** get rewritten when you change your display language later.
Everything else (the log's column headers, the rest of the UI) is fully
translated.

## Testing

### Unit / integration (Vitest)

Every component, page, context, and utility module has tests under a
`__tests__/` folder next to the code it covers (e.g.
`src/ui/__tests__/Button.test.tsx`, `src/pages/__tests__/DashboardPage.test.tsx`),
using Vitest + React Testing Library + jsdom. The real backend is never
called here: `src/test/fakeApi.ts` stubs `fetch` with an in-memory
implementation of the API contract (connectors, save conflicts, versions,
archiving, import…), so pages are tested through the real HTTP client.

The server has its own suite (`cd server && npm test`): it covers the
database layer and the HTTP API through supertest, against a throwaway
Postgres database created and dropped on each run.

```bash
npm run test       # run the full suite once (same as npm run test:ui)
npm run test:watch # re-run on file changes
npm run coverage   # run with a v8 coverage report
```

Test environment notes (`src/test/`):

- **Browser storage on newer Node versions.** Node 25+ (and Node 22/24 with
  `--experimental-webstorage`) define their own `localStorage` /
  `sessionStorage` globals, and Vitest's jsdom environment doesn't replace
  globals that already exist. Without a fix, every suite fails during setup
  at `localStorage.getItem(STORAGE_KEY)` in `src/i18n`. `setupStorage.ts`
  (the first entry in `setupFiles`) points both globals back at jsdom's
  storage, falling back to the in-memory `memoryStorage.ts` mock when there
  is no jsdom window. Nothing extra to pass: `npm run test:ui` works the same
  on every supported Node version.
- **Lazy views.** The Scripts editor, the Downloads tab (recharts) and the
  lazy pages are compiled on first import, which can take longer than
  Testing Library's `findBy*` timeout. Test files that render them call
  `preloadLazy(...)` (`preloadLazy.ts`) in `beforeAll`.
- **jsdom gaps** (no layout, Blob URLs or downloads) are stubbed in
  `setup.ts`.

### End-to-end (Playwright)

`e2e/` drives a real Chromium browser against the real stack — the actual
Vite dev server, the actual Express API, and a real Postgres database —
covering registration/login, connector create/edit/save, scripts typed into
CodeMirror and shipped in the downloaded ZIP (unzipped and checked in the
test), download metrics, versions and
restore, save conflicts between two users, write-only secrets, search and
filters, the browser-storage migration, drag-and-drop reordering, presets,
table column customization, downloads, analytics, a 390px phone, and the language
switcher.

```bash
# Requires Docker running; everything else is automated.
npx playwright install chromium   # first run only
npm run test:e2e
```

`playwright.config.ts`'s `globalSetup` (`e2e/global-setup.ts`) automatically
starts Postgres via `docker compose`, waits for it to be healthy, runs the
database migration, and waits for the backend's `/api/health` to respond —
so you just need the backend (`cd server && npm run dev`) already running
and Docker available. The frontend dev server is started automatically by
Playwright if it isn't already running.

## Tech stack

- React + TypeScript, React Router, Recharts (lazy-loaded), Vite
- `@dnd-kit` for parameter drag-and-drop
- `i18next` / `react-i18next` for internationalization
- **Backend:** Node, Express, Drizzle ORM, Postgres (Docker), Zod, bcryptjs, jsonwebtoken
- **Testing:** Vitest + React Testing Library (unit/integration), Playwright (E2E)

## Scripts

Frontend (repo root):

| Command             | Description                                                   |
| -------------------- | --------------------------------------------------------------- |
| `npm run dev`        | Start the Vite dev server                                       |
| `npm run build`      | Type-check and build a static production bundle into `dist/`    |
| `npm run preview`    | Preview the production build locally                            |
| `npm run typecheck`  | Run TypeScript type checking only                                |
| `npm run test`       | Run the unit/integration test suite once                        |
| `npm run test:watch` | Run the unit/integration suite in watch mode                     |
| `npm run coverage`   | Run the unit/integration suite with a coverage report            |
| `npm run test:e2e`   | Run the Playwright E2E suite (see above for prerequisites)       |

Backend (`server/`):

| Command              | Description                                      |
| --------------------- | --------------------------------------------------- |
| `npm run dev`         | Start the API with hot reload (`tsx watch`)          |
| `npm run build`       | Compile to `dist/`                                   |
| `npm run start`       | Run the compiled build                               |
| `npm run db:generate` | Generate a Drizzle migration from the schema         |
| `npm run db:migrate`  | Apply pending migrations to the configured database  |
| `npm run test`        | DB + HTTP API tests against a throwaway Postgres database (needs Postgres running) |
| `npm run db:archive-versions` | Run version retention now (as `system_default`) |
| `npm run db:purge-connector -- <id>` | Permanently delete a connector and its history (as `system_default`) |

## Using the app

1. **Start Postgres and the API** (see [Running the backend](#running-the-backend)).
2. **Start the frontend** (`npm run dev`) and open it (typically `http://localhost:5173`).
3. On the login screen, click **"Don't have an account? Sign up"** to
   register, or log in if you already have an account.
4. On the **Connectors** list, click **+ New connector**, give it a name,
   pick a type (and optionally an endpoint), then **Create connector**; its
   detail page opens at version 1.
5. Fill in name, description, connector type, and endpoint/URL.
6. Click **✨ Apply \<Type\> Preset** to add that connector type's common
   parameters, **+ Add Parameter** to add your own, and drag the ⠿ handle to
   reorder them.
7. Click **Save changes** (or press Ctrl/⌘+S). Nothing is stored until you
   save, and you'll be asked before leaving or logging out with unsaved
   changes. Each save creates a new **version**; see and restore them on the
   **Versions** tab, and the full timeline on **Activity**.
8. Add scripts on the **Scripts** tab (Python or JavaScript), then click
   **⬇ Download ZIP** to preview and download the package; the **▾** menu
   also exports `connector.json`. Each download appears on the
   **Downloads** tab. On the list, the **Import / Export** menu exports
   every connector as JSON or CSV and imports an exported file; **⚙ Columns**
   shows or hides table columns.
9. Open **Analytics** in the top navigation to see live charts, and
   **⬇ Export Analytics Report** to download every computed metric as JSON.
10. Use the language dropdown in the nav bar to switch between English and
    Spanish, and **Log out** to end the session.

## Data model

Connectors live in Postgres (`server/src/db/schema.ts`):

- `connectors` (working copy)
- `connector_parameters` (secret values encrypted)
- `connector_versions` (immutable version history, captured by DB triggers;
  archived by retention)
- `connector_downloads` (append-only; fed by M4)
- `activity_events` (append-only)
- `users` (`is_system` marks `system_default`)
- the `connector_overview` view (the single Ready/Draft rule)

Full reference, with the design rationale and a real versioning walkthrough:
[`docs/feed-connector-plan/DB_SCHEMA.md`](docs/feed-connector-plan/DB_SCHEMA.md).
Generated DDL: [`docs/feed-connector-plan/db/schema.sql`](docs/feed-connector-plan/db/schema.sql).

## Project structure

```
server/                    API (separate Node package)
  src/
    app.ts                 createApp(): middleware + routers (used by index.ts and tests)
    index.ts               loads config, starts the API + the hourly retention job
    config/                env validation (SECRETS_KEY, CORS_ORIGIN, VERSION_RETENTION_DAYS…)
    db/                    Drizzle schema, versioning helpers (withActor…), CLI scripts
    routes/                auth, connectors, analytics
    services/connectors.ts all connector logic (one request = one transaction)
    services/downloads.ts  package preview + download recording
    services/metrics.ts    download metrics (calendar days in the viewer's time zone)
    lib/package.ts         deterministic ZIP / connector.json / .env.example / README builder
    schemas/               Zod request schemas
    lib/                   secret encryption, connector types/presets, activity text
    middleware/            requireAuth
    http/errors.ts         { code, error } error contract
    jobs/                  version retention (archiving)
    test/                  throwaway-database setup, supertest helpers
  drizzle/                 migrations (0002/0004/0006 are hand-written versioning SQL)

e2e/                       Playwright specs against the real API + Postgres

src/
  api/                     typed client, wire types, mappers, TanStack Query hooks
  ui/                      Button, Input, Select, Table, Badge, Modal, ConfirmDialog,
                           Menu, Tabs, Toast, EmptyState, Skeleton, ErrorState
  components/              CodeEditor (CodeMirror 6), ScriptsPanel, DownloadDialog,
                           DownloadsPanel, WorkspaceDownloads,
                           NavBar, CreateConnectorDialog, MigrationBanner, AppEditor,
                           ParameterEditor, ReadinessPanel, VersionsPanel, ActivityLog, …
  pages/                   LoginPage, DashboardPage, AppDetailPage, AnalyticsPage
  hooks/                   useUnsavedChangesGuard (navigation + logout + beforeunload)
  lib/                     analytics, readiness (mirror of the DB rule), presets, changes
  context/                 AuthContext
  i18n/                    en + es
  test/                    fakeApi (in-memory API contract), render helpers
  storage.ts               legacy localStorage reader for the one-time migration
```

## Deploying

**Frontend:** `npm run build` produces a static `dist/` folder, hostable
anywhere (GitHub Pages, Netlify, Vercel static, S3, or `npm run preview`
locally). Because routing uses React Router's `BrowserRouter`, the host
needs to rewrite unknown paths back to `index.html` (standard SPA fallback)
for direct links like `/connectors/<id>` to work on refresh. Set `VITE_API_URL`
at build time to point at your deployed backend.

**Backend:** `cd server && npm run build && npm run start` runs the
compiled API; it needs `DATABASE_URL`, `JWT_SECRET` and `SECRETS_KEY` (plus
`CORS_ORIGIN` set to the frontend's origin) in its environment, and a
reachable Postgres instance with migrations applied (`npm run db:migrate`).
Retention runs inside the API process; `npm run db:archive-versions` can run
it from cron instead.
