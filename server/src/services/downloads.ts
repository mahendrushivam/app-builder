import { and, eq } from 'drizzle-orm'
import { activityEvents, connectorDownloads, connectors, connectorVersions as cv, users } from '../db/schema.js'
import type { DownloadFormat } from '../db/schema.js'
import type { Database } from '../db/versioning.js'
import { notFound } from '../http/errors.js'
import { buildZip, packageBaseName, packageFiles, packageWarnings } from '../lib/package.js'
import type { PackageSource } from '../lib/package.js'

/**
 * The connector's CURRENT version, read from its immutable snapshot: the
 * package is exactly that version, even if someone saves a moment later.
 * (The head version is never archived, so its content is always present.)
 */
export async function loadPackageSource(db: Database, id: string): Promise<PackageSource> {
  const [head] = await db
    .select({ currentVersion: connectors.currentVersion, deletedAt: connectors.deletedAt })
    .from(connectors)
    .where(eq(connectors.id, id))
  if (!head || head.deletedAt) throw notFound()
  const [v] = await db
    .select({
      version: cv.version,
      name: cv.name,
      description: cv.description,
      connectorType: cv.connectorType,
      endpoint: cv.endpoint,
      parameters: cv.parameters,
      scripts: cv.scripts,
      configHash: cv.configHash,
      createdAt: cv.createdAt,
      author: users.username,
    })
    .from(cv)
    .innerJoin(users, eq(users.id, cv.createdBy))
    .where(and(eq(cv.connectorId, id), eq(cv.version, head.currentVersion)))
  if (!v || v.name === null || v.connectorType === null || v.parameters === null) throw notFound()
  return {
    connectorId: id,
    name: v.name,
    description: v.description ?? '',
    connectorType: v.connectorType,
    endpoint: v.endpoint ?? '',
    version: v.version,
    configHash: v.configHash,
    savedAt: v.createdAt,
    savedBy: v.author,
    parameters: v.parameters,
    scripts: v.scripts ?? [],
  }
}

/** Preview for the download dialog: what's in the ZIP, sizes, warnings. Not counted. */
export async function previewPackage(db: Database, id: string, options: { includeReadme: boolean }) {
  const src = await loadPackageSource(db, id)
  const files = packageFiles(src, options).map((f) => ({
    path: f.path,
    kind: f.description,
    size: Buffer.byteLength(f.content, 'utf8'),
  }))
  const warnings = packageWarnings(src)
  return {
    version: src.version,
    savedAt: src.savedAt,
    savedBy: src.savedBy,
    rootFolder: packageBaseName(src).replace(/-v\d+$/, ''),
    filename: `${packageBaseName(src)}.zip`,
    files,
    totalSize: files.reduce((sum, f) => sum + f.size, 0),
    zipSize: buildZip(src, options).byteLength,
    status: warnings.length ? 'draft' : 'ready',
    warnings,
    secretKeys: src.parameters.filter((p) => p.type === 'secret').map((p) => p.key),
  }
}

const ACTIONS: Record<DownloadFormat, string> = {
  zip: 'Downloaded ZIP',
  json: 'Exported connector.json',
}

/** One completed download: the metrics event plus an activity entry. */
export async function recordDownload(
  db: Database,
  event: { connectorId: string; version: number; userId: number; format: DownloadFormat; sizeBytes: number },
) {
  await db.transaction(async (tx) => {
    await tx.insert(connectorDownloads).values(event)
    await tx.insert(activityEvents).values({
      connectorId: event.connectorId,
      userId: event.userId,
      action: `${ACTIONS[event.format]} (version ${event.version})`,
      version: event.version,
    })
  })
}
