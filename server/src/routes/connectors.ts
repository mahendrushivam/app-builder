import { Router } from 'express'
import type { Request, Response } from 'express'
import type { DownloadFormat } from '../db/schema.js'
import { buildZip, manifestJson, packageBaseName } from '../lib/package.js'
import { loadPackageSource, previewPackage, recordDownload } from '../services/downloads.js'
import { connectorDownloadMetrics, downloadsCsv, listDownloads } from '../services/metrics.js'
import { currentUser } from '../middleware/requireAuth.js'
import { notFound } from '../http/errors.js'
import {
  activityQuery,
  createConnectorBody,
  downloadsQuery,
  importConnectorsBody,
  metricsQuery,
  packageQuery,
  listConnectorsQuery,
  restoreVersionBody,
  saveConnectorBody,
  uuidParam,
  versionParam,
  versionsQuery,
} from '../schemas/connectors.js'
import {
  activityTimeline,
  createConnector,
  deleteConnector,
  getConnector,
  getVersion,
  importConnectors,
  listConnectors,
  listVersions,
  purge,
  restoreVersion,
  saveConnector,
} from '../services/connectors.js'
import type { ServiceDeps } from '../services/connectors.js'

/** A malformed id can't exist: 404, same as an unknown one. */
function connectorId(raw: string | string[] | undefined): string {
  const parsed = uuidParam.safeParse(raw)
  if (!parsed.success) throw notFound()
  return parsed.data
}

function versionNumber(raw: string | string[] | undefined): number {
  const parsed = versionParam.safeParse(raw)
  if (!parsed.success) throw notFound('Version')
  return parsed.data
}

/**
 * Sends a package and records the download as part of the response:
 *  1. the whole body is written (no Content-Length, so the response is only
 *     complete when we end it);
 *  2. once the body has been flushed to the connection, the download is
 *     recorded (a client that disconnects mid-transfer fails the write and is
 *     not counted);
 *  3. only then is the response ended.
 * So when the browser sees a finished download, it's already in the metrics:
 * refreshing them right away can't show a stale count.
 */
function sendPackage(
  res: Response,
  body: Uint8Array | string,
  meta: { filename: string; contentType: string; version: number },
  record: (sizeBytes: number) => Promise<void>,
) {
  const buffer = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body)
  res.setHeader('Content-Type', meta.contentType)
  res.setHeader('Content-Disposition', `attachment; filename="${meta.filename}"`)
  res.setHeader('X-Connector-Version', String(meta.version))
  res.setHeader('Cache-Control', 'no-store')
  res.write(buffer, (err) => {
    if (err || res.destroyed) return // client went away: not a completed download
    record(buffer.byteLength)
      .catch((e) => console.error('[downloads] failed to record download', e))
      .finally(() => res.end())
  })
}

/** All routes require auth (mounted behind requireAuth in app.ts). */
export function connectorsRouter(deps: ServiceDeps): Router {
  const router = Router()

  router.get('/', async (req, res) => {
    res.json(await listConnectors(deps, listConnectorsQuery.parse(req.query)))
  })

  router.post('/', async (req, res) => {
    const body = createConnectorBody.parse(req.body)
    res.status(201).json(await createConnector(deps, currentUser(req), body))
  })

  // One-time import of connectors stored in the browser (idempotent).
  router.post('/import', async (req, res) => {
    const body = importConnectorsBody.parse(req.body)
    res.json(await importConnectors(deps, currentUser(req), body))
  })

  router.get('/:id', async (req, res) => {
    res.json(await getConnector(deps, connectorId(req.params.id)))
  })

  // Manual save of the whole config (expectedVersion → 409 on conflict).
  router.put('/:id', async (req, res) => {
    const id = connectorId(req.params.id)
    const body = saveConnectorBody.parse(req.body)
    res.json(await saveConnector(deps, currentUser(req), id, body))
  })

  // Soft delete (history, downloads and activity are kept).
  router.delete('/:id', async (req, res) => {
    await deleteConnector(deps, currentUser(req), connectorId(req.params.id))
    res.status(204).end()
  })

  // Permanent delete of the connector and ALL history: creator only
  // (system_default can purge via `npm run db:purge-connector`).
  router.post('/:id/purge', async (req, res) => {
    await purge(deps, currentUser(req), connectorId(req.params.id))
    res.status(204).end()
  })

  router.get('/:id/versions', async (req, res) => {
    const q = versionsQuery.parse(req.query)
    res.json(await listVersions(deps, connectorId(req.params.id), q))
  })

  router.get('/:id/versions/:version', async (req, res) => {
    res.json(await getVersion(deps, connectorId(req.params.id), versionNumber(req.params.version)))
  })

  router.post('/:id/versions/:version/restore', async (req, res) => {
    const id = connectorId(req.params.id)
    const version = versionNumber(req.params.version)
    const body = restoreVersionBody.parse(req.body)
    res.json(await restoreVersion(deps, currentUser(req), id, version, body))
  })

  router.get('/:id/activity', async (req, res) => {
    const q = activityQuery.parse(req.query)
    res.json(await activityTimeline(deps, connectorId(req.params.id), q))
  })

  // ── Milestone 4: packages ──────────────────────────────────────────────

  // What the ZIP will contain (not counted as a download).
  router.get('/:id/package', async (req, res) => {
    const { readme } = packageQuery.parse(req.query)
    res.json(await previewPackage(deps.db, connectorId(req.params.id), { includeReadme: readme }))
  })

  const download = (format: DownloadFormat) => async (req: Request, res: Response) => {
    const id = connectorId(req.params.id)
    const user = currentUser(req)
    const { readme } = packageQuery.parse(req.query)
    const src = await loadPackageSource(deps.db, id)
    const base = packageBaseName(src)
    const [body, filename, contentType] =
      format === 'zip'
        ? [buildZip(src, { includeReadme: readme }), `${base}.zip`, 'application/zip']
        : [manifestJson(src), `${base}.connector.json`, 'application/json']
    sendPackage(res, body, { filename, contentType, version: src.version }, (sizeBytes) =>
      recordDownload(deps.db, { connectorId: id, version: src.version, userId: user.id, format, sizeBytes }),
    )
  }
  router.get('/:id/download.zip', download('zip'))
  router.get('/:id/download.json', download('json'))

  // ── Milestone 5: download metrics ──────────────────────────────────────

  router.get('/:id/metrics/downloads', async (req, res) => {
    const q = metricsQuery.parse(req.query)
    res.json(await connectorDownloadMetrics(deps.db, connectorId(req.params.id), q.range, q.tz))
  })

  router.get('/:id/downloads', async (req, res) => {
    const q = downloadsQuery.parse(req.query)
    res.json(await listDownloads(deps.db, connectorId(req.params.id), q))
  })

  router.get('/:id/downloads.csv', async (req, res) => {
    const id = connectorId(req.params.id)
    const csv = await downloadsCsv(deps.db, id)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="downloads-${id}.csv"`)
    res.send(csv)
  })

  return router
}
