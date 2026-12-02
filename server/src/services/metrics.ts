import { sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Database } from '../db/versioning.js'
import { HttpError, notFound } from '../http/errors.js'

// Download metrics (Milestone 5). Definitions (also in docs/…/PLAN.md §5.4):
//  • Downloads: completed, authenticated package responses (zip + json).
//  • Windows are CALENDAR days in the viewer's time zone: "30d" = today and
//    the 29 days before it. The previous period is the same length, just before.
//  • Unique downloaders: distinct users in the window.
//  • Workspace figures only count live (non-deleted) connectors, so the sum of
//    per-connector totals equals the workspace total.

export const RANGES = ['7d', '30d', '90d', 'all'] as const
export type Range = (typeof RANGES)[number]
const RANGE_DAYS: Record<Range, number | null> = { '7d': 7, '30d': 30, '90d': 90, all: null }
/** "All time" daily series is capped to the last year. */
const MAX_SERIES_DAYS = 366

const knownZones = new Set<string>(['UTC'])

/** Accepts IANA names that both Node and Postgres know; defaults to UTC. */
export async function resolveTimeZone(db: Database, tz: string | undefined): Promise<string> {
  const zone = tz?.trim() || 'UTC'
  if (knownZones.has(zone)) return zone
  const rows = await db.execute<{ ok: number }>(sql`SELECT 1 AS ok FROM pg_timezone_names WHERE name = ${zone}`)
  if (rows.length === 0) throw new HttpError(400, 'validation_error', `Unknown time zone "${zone}"`)
  knownZones.add(zone)
  return zone
}

const localToday = (tz: string) => sql`(now() AT TIME ZONE ${tz})::date`

/** Start (timestamptz) of a window of `days` calendar days ending today, in `tz`. */
export const windowStart = (tz: string, days: number) =>
  sql`((date_trunc('day', now() AT TIME ZONE ${tz}) - make_interval(days => ${days - 1})) AT TIME ZONE ${tz})`

function dailySeries(tz: string, fromDate: SQL, filter: SQL) {
  return sql<{ date: string; count: number }>`
    SELECT to_char(days.day, 'YYYY-MM-DD') AS date, count(d.id)::int AS count
      FROM generate_series(${fromDate}, ${localToday(tz)}, interval '1 day') AS days(day)
      LEFT JOIN connector_downloads d
        ON (d.created_at AT TIME ZONE ${tz})::date = days.day::date AND ${filter}
     GROUP BY days.day
     ORDER BY days.day`
}

async function ensureLive(db: Database, id: string) {
  const rows = await db.execute<{ current_version: number; created_at: string }>(
    sql`SELECT current_version, created_at FROM connectors WHERE id = ${id} AND deleted_at IS NULL`,
  )
  if (rows.length === 0) throw notFound()
  return rows[0]
}

export async function connectorDownloadMetrics(db: Database, id: string, range: Range, tzInput?: string) {
  const tz = await resolveTimeZone(db, tzInput)
  const connector = await ensureLive(db, id)
  const days = RANGE_DAYS[range]
  const start = days ? windowStart(tz, days) : sql`'-infinity'::timestamptz`
  const mine = sql`d.connector_id = ${id}`
  const seriesFrom = days
    ? sql`(${localToday(tz)} - ${days - 1}::int)`
    : sql`GREATEST((${connector.created_at}::timestamptz AT TIME ZONE ${tz})::date, ${localToday(tz)} - ${MAX_SERIES_DAYS - 1}::int)`

  const [[totals], previous, [last], daily, byVersion, byFormat, topUsers] = await Promise.all([
    db.execute<{ total: number; unique_users: number; on_latest: number }>(sql`
      SELECT count(*)::int AS total, count(DISTINCT d.user_id)::int AS unique_users,
             (count(*) FILTER (WHERE d.version = ${connector.current_version}))::int AS on_latest
        FROM connector_downloads d WHERE ${mine} AND d.created_at >= ${start}`),
    days
      ? db.execute<{ total: number }>(sql`
          SELECT count(*)::int AS total FROM connector_downloads d
           WHERE ${mine} AND d.created_at >= ${windowStart(tz, days * 2)} AND d.created_at < ${start}`)
      : Promise.resolve(null),
    db.execute<{ at: string; username: string; version: number; format: string }>(sql`
      SELECT d.created_at AS at, u.username, d.version, d.format
        FROM connector_downloads d JOIN users u ON u.id = d.user_id
       WHERE ${mine} ORDER BY d.created_at DESC LIMIT 1`),
    db.execute<{ date: string; count: number }>(dailySeries(tz, seriesFrom, mine)),
    db.execute<{ version: number; count: number; archived: boolean }>(sql`
      SELECT d.version, count(*)::int AS count, bool_or(v.archived_at IS NOT NULL) AS archived
        FROM connector_downloads d
        JOIN connector_versions v ON v.connector_id = d.connector_id AND v.version = d.version
       WHERE ${mine} AND d.created_at >= ${start}
       GROUP BY d.version ORDER BY d.version DESC`),
    db.execute<{ format: 'zip' | 'json'; count: number }>(sql`
      SELECT d.format, count(*)::int AS count FROM connector_downloads d
       WHERE ${mine} AND d.created_at >= ${start} GROUP BY d.format`),
    db.execute<{ username: string; count: number }>(sql`
      SELECT u.username, count(*)::int AS count
        FROM connector_downloads d JOIN users u ON u.id = d.user_id
       WHERE ${mine} AND d.created_at >= ${start}
       GROUP BY u.username ORDER BY count(*) DESC, u.username LIMIT 5`),
  ])

  return {
    range,
    timeZone: tz,
    currentVersion: connector.current_version,
    total: totals.total,
    previousTotal: previous ? previous[0].total : null,
    uniqueUsers: totals.unique_users,
    /** Share of the window's downloads that were of the current version (null if none). */
    onLatestVersion: totals.total ? totals.on_latest / totals.total : null,
    lastDownload: last ? { at: new Date(last.at), user: last.username, version: last.version, format: last.format } : null,
    daily: [...daily],
    byVersion: [...byVersion],
    byFormat: { zip: 0, json: 0, ...Object.fromEntries(byFormat.map((f) => [f.format, f.count])) },
    topUsers: [...topUsers],
  }
}

export async function listDownloads(db: Database, id: string, opts: { limit: number; before?: string }) {
  await ensureLive(db, id)
  const rows = await db.execute<{ id: number; at: string; username: string; version: number; format: string; size_bytes: number }>(sql`
    SELECT d.id, d.created_at AS at, u.username, d.version, d.format, d.size_bytes
      FROM connector_downloads d JOIN users u ON u.id = d.user_id
     WHERE d.connector_id = ${id}
       ${opts.before ? sql`AND d.created_at < ${opts.before}::timestamptz` : sql``}
     ORDER BY d.created_at DESC, d.id DESC
     LIMIT ${opts.limit}`)
  const items = rows.map((r) => ({
    id: Number(r.id),
    at: new Date(r.at),
    user: r.username,
    version: r.version,
    format: r.format,
    sizeBytes: r.size_bytes,
  }))
  return { items, nextBefore: items.length === opts.limit ? items[items.length - 1].at.toISOString() : null }
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Raw download events as CSV (newest first, capped at 50,000 rows). */
export async function downloadsCsv(db: Database, id: string): Promise<string> {
  const { items } = await listDownloads(db, id, { limit: 50_000 })
  const lines = ['downloaded_at,user,version,format,size_bytes']
  for (const d of items) lines.push([d.at.toISOString(), d.user, d.version, d.format, d.sizeBytes].map(csvCell).join(','))
  return `${lines.join('\n')}\n`
}

export async function workspaceDownloadMetrics(db: Database, range: Range, tzInput?: string) {
  const tz = await resolveTimeZone(db, tzInput)
  const days = RANGE_DAYS[range]
  const start = days ? windowStart(tz, days) : sql`'-infinity'::timestamptz`
  const live = sql`d.connector_id IN (SELECT id FROM connectors WHERE deleted_at IS NULL)`
  const seriesFrom = days
    ? sql`(${localToday(tz)} - ${days - 1}::int)`
    : sql`GREATEST(COALESCE((SELECT (min(created_at) AT TIME ZONE ${tz})::date FROM connector_downloads), ${localToday(tz)}), ${localToday(tz)} - ${MAX_SERIES_DAYS - 1}::int)`

  const [[totals], previous, [liveCount], [median], daily, previousDaily, top, never] = await Promise.all([
    db.execute<{ total: number; unique_users: number; connectors: number }>(sql`
      SELECT count(*)::int AS total, count(DISTINCT d.user_id)::int AS unique_users,
             count(DISTINCT d.connector_id)::int AS connectors
        FROM connector_downloads d WHERE ${live} AND d.created_at >= ${start}`),
    days
      ? db.execute<{ total: number }>(sql`
          SELECT count(*)::int AS total FROM connector_downloads d
           WHERE ${live} AND d.created_at >= ${windowStart(tz, days * 2)} AND d.created_at < ${start}`)
      : Promise.resolve(null),
    db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM connectors WHERE deleted_at IS NULL`),
    db.execute<{ median: number | null }>(sql`
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY n) AS median FROM (
        SELECT count(d.id) AS n FROM connectors c
          LEFT JOIN connector_downloads d ON d.connector_id = c.id AND d.created_at >= ${start}
         WHERE c.deleted_at IS NULL GROUP BY c.id) per_connector`),
    db.execute<{ date: string; count: number }>(dailySeries(tz, seriesFrom, live)),
    days
      ? db.execute<{ date: string; count: number }>(sql`
          SELECT to_char(days.day, 'YYYY-MM-DD') AS date, count(d.id)::int AS count
            FROM generate_series(${localToday(tz)} - ${days * 2 - 1}::int, ${localToday(tz)} - ${days}::int, interval '1 day') AS days(day)
            LEFT JOIN connector_downloads d
              ON (d.created_at AT TIME ZONE ${tz})::date = days.day::date AND ${live}
           GROUP BY days.day ORDER BY days.day`)
      : Promise.resolve(null),
    db.execute<{ id: string; name: string; connector_type: string; status: string; downloads: number; unique_users: number }>(sql`
      SELECT o.id, o.name, o.connector_type, o.status, count(d.id)::int AS downloads,
             count(DISTINCT d.user_id)::int AS unique_users
        FROM connector_overview o
        JOIN connector_downloads d ON d.connector_id = o.id AND d.created_at >= ${start}
       GROUP BY o.id, o.name, o.connector_type, o.status
       ORDER BY count(d.id) DESC, o.name LIMIT 10`),
    db.execute<{ id: string; name: string; status: string; total: number }>(sql`
      SELECT o.id, o.name, o.status, count(*) OVER ()::int AS total
        FROM connector_overview o
       WHERE NOT EXISTS (SELECT 1 FROM connector_downloads d WHERE d.connector_id = o.id)
       ORDER BY o.updated_at DESC LIMIT 10`),
  ])

  return {
    range,
    timeZone: tz,
    total: totals.total,
    previousTotal: previous ? previous[0].total : null,
    uniqueUsers: totals.unique_users,
    connectorsDownloaded: totals.connectors,
    liveConnectors: liveCount.n,
    medianPerConnector: median.median === null ? 0 : Number(median.median),
    daily: [...daily],
    previousDaily: previousDaily ? [...previousDaily] : null,
    topConnectors: top.map((t) => ({
      id: t.id,
      name: t.name,
      connectorType: t.connector_type,
      status: t.status,
      downloads: t.downloads,
      uniqueUsers: t.unique_users,
    })),
    neverDownloaded: {
      total: never[0]?.total ?? 0,
      items: never.map((n) => ({ id: n.id, name: n.name, status: n.status })),
    },
  }
}

/** Per-day counts (last 30 calendar days in `tz`) for a page of connectors: the list sparklines. */
export async function downloadTrends(db: Database, ids: string[], tz: string): Promise<Map<string, number[]>> {
  const trends = new Map<string, number[]>()
  if (ids.length === 0) return trends
  const rows = await db.execute<{ connector_id: string; count: number }>(sql`
    SELECT ids.id AS connector_id, days.day, count(d.id)::int AS count
      FROM unnest(ARRAY[${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)}]) AS ids(id)
     CROSS JOIN generate_series(${localToday(tz)} - 29, ${localToday(tz)}, interval '1 day') AS days(day)
      LEFT JOIN connector_downloads d
        ON d.connector_id = ids.id AND (d.created_at AT TIME ZONE ${tz})::date = days.day::date
     GROUP BY ids.id, days.day
     ORDER BY ids.id, days.day`)
  for (const r of rows) {
    const list = trends.get(r.connector_id) ?? []
    list.push(r.count)
    trends.set(r.connector_id, list)
  }
  return trends
}
