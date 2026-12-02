import { vi } from 'vitest'
import { connectorReadiness } from '../lib/readiness'
import { getPresetFields } from '../lib/parameterPresets'
import { toLabel } from '../api/connectorTypes'
import type {
  ApiParameter,
  ChangeKind,
  ConnectorDetail,
  ConnectorScript,
  ConnectorTypeSlug,
  ListResponse,
  TimelineEntry,
  VersionSummary,
} from '../api/types'

export interface FakeDownload {
  user: string
  version: number
  format: 'zip' | 'json'
  at: string
}

// In-memory fake of the real API contract (server/src/routes + services),
// installed as global fetch. Component tests exercise real HTTP calls through
// src/api/client.ts without a server; the Playwright suite covers the real one.

interface StoredParam extends ApiParameter {
  secret?: string | null
}

interface StoredConnector {
  detail: ConnectorDetail
  params: StoredParam[]
  versions: (VersionSummary & { config: unknown })[]
  events: TimelineEntry[]
  deleted: boolean
  importKey?: string
  downloads: FakeDownload[]
}

export interface FakeApi {
  fetch: ReturnType<typeof vi.fn>
  connectors: Map<string, StoredConnector>
  /** Seed a connector directly (as `username`). Returns its detail. */
  seed: (input: SeedInput, username?: string) => ConnectorDetail
  /** Simulates another user saving: bumps the version server-side. */
  saveAs: (id: string, username: string, patch: Partial<Pick<ConnectorDetail, 'name' | 'description' | 'endpoint'>>) => void
  /** Marks a version archived, freezing its download count. */
  archive: (id: string, version: number, downloadCount?: number) => void
  /** Requests received, for asserting on bodies. */
  requests: { method: string; path: string; body: any }[]
  /** Make the next request matching `path` fail with this status. */
  failNext: (pathPrefix: string, status: number, code?: string) => void
  /** Record downloads directly (as if users had downloaded the current version). */
  addDownloads: (id: string, downloads: Partial<FakeDownload>[]) => void
}

export interface SeedInput {
  name: string
  connectorType?: ConnectorTypeSlug
  endpoint?: string
  description?: string
  parameters?: { key: string; type?: ApiParameter['type']; required?: boolean; value?: string | null }[]
  scripts?: Omit<ConnectorScript, 'id'>[]
}

let counter = 0
const uuid = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const now = () => new Date(Date.UTC(2026, 0, 1, 12, 0, counter)).toISOString()

function json(status: number, data?: unknown): Response {
  return new Response(data === undefined ? null : JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const FIELD_LABELS: Record<string, string> = {
  name: 'name',
  description: 'description',
  connectorType: 'connector type',
  endpoint: 'endpoint',
  parameters: 'parameters',
}

function describe(kind: ChangeKind, fields: string[], from: number | null): string {
  if (kind === 'create') return 'Created connector'
  if (kind === 'import') return 'Imported connector'
  if (kind === 'restore') return `Restored version ${from}`
  const labels = fields.map((f) => FIELD_LABELS[f])
  return `Updated ${labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`}`
}

export function installFakeApi(usernames: string[] = ['alice']): FakeApi {
  const users = new Map(usernames.map((u, i) => [u, { id: i + 1, username: u, password: 'password123' }]))
  const connectors = new Map<string, StoredConnector>()
  const requests: FakeApi['requests'] = []
  const failures: { prefix: string; status: number; code: string }[] = []

  function userFor(init?: RequestInit) {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization
    const name = auth?.match(/^Bearer token-(.+)$/)?.[1]
    return name ? users.get(name) : undefined
  }

  function recompute(c: StoredConnector) {
    const d = c.detail
    d.parameters = c.params.map(({ secret: _secret, ...p }) => p)
    const r = connectorReadiness({
      endpoint: d.endpoint,
      parameters: d.parameters.map((p) => ({ ...p, value: p.value ?? '' })),
    })
    d.status = r.status
    d.readiness = {
      hasValidEndpoint: r.hasValidEndpoint,
      missingRequiredCount: r.missingRequired.length,
      blankKeyCount: r.blankKeys.length,
      duplicateKeyCount: r.duplicateEnvNames.length,
    }
    d.parameterCount = d.parameters.length
    d.scriptCount = d.scripts.length
    d.downloads30d = c.downloads.length
  }

  function configOf(c: StoredConnector) {
    const d = c.detail
    return {
      name: d.name,
      description: d.description,
      connectorType: d.connectorType,
      endpoint: d.endpoint,
      parameters: c.params.map((p) => ({ id: p.id, key: p.key, type: p.type, required: p.required, value: p.value, hasValue: p.hasValue })),
      scripts: c.detail.scripts.map((x) => ({ ...x })),
    }
  }

  function addVersion(c: StoredConnector, username: string, kind: ChangeKind, fields: string[], from: number | null = null) {
    const user = users.get(username)!
    const version = c.versions.length + 1
    const at = now()
    c.versions.push({
      version,
      parentVersion: version > 1 ? version - 1 : null,
      changeKind: kind,
      restoredFromVersion: from,
      changedFields: fields,
      changeNote: null,
      summary: describe(kind, fields, from),
      configHash: `hash${version}`,
      createdBy: { id: user.id, username },
      createdAt: at,
      archived: false,
      archivedAt: null,
      downloadCount: 0,
      config: configOf(c),
    })
    c.detail.currentVersion = version
    c.detail.updatedBy = { id: user.id, username }
    c.detail.updatedAt = at
  }

  function toParams(input: any[], existing: StoredParam[]): { params: StoredParam[]; rotated: string[] } {
    const byId = new Map(existing.map((p) => [p.id, p]))
    const rotated: string[] = []
    const params = input.map((p) => {
      const prev = p.id ? byId.get(p.id) : undefined
      const id = prev?.id ?? uuid()
      if (p.type !== 'secret') {
        const value = p.value ?? ''
        return { id, key: p.key, type: p.type, required: !!p.required, value, hasValue: value.trim() !== '' }
      }
      let secret: string | null
      if (p.value === undefined) secret = prev?.secret ?? null
      else if (p.value === null || p.value === '') secret = null
      else {
        secret = p.value
        if (prev?.secret) rotated.push(p.key)
      }
      return { id, key: p.key, type: p.type, required: !!p.required, value: null, hasValue: secret !== null, secret }
    })
    return { params, rotated }
  }

  function toScripts(input: any[], existing: ConnectorScript[]): ConnectorScript[] {
    const owned = new Set(existing.map((s) => s.id))
    return input.map((s) => ({
      id: s.id && owned.has(s.id) ? s.id : uuid(),
      filename: s.filename,
      language: s.language,
      content: s.content,
    }))
  }

  function scriptError(scripts: any[] | undefined): string | null {
    const seen = new Set<string>()
    for (const s of scripts ?? []) {
      if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(py|js|mjs)$/.test(s.filename)) return `scripts: bad filename ${s.filename}`
      if (seen.has(s.filename.toLowerCase())) return 'scripts: duplicate'
      seen.add(s.filename.toLowerCase())
    }
    return null
  }

  function create(body: any, username: string, kind: ChangeKind = 'create', importKey?: string): StoredConnector {
    const user = users.get(username)!
    const id = uuid()
    let input = body.parameters ?? []
    if (body.applyPreset) {
      const present = new Set(input.map((p: any) => p.key.toLowerCase()))
      input = [
        ...input,
        ...getPresetFields(toLabel(body.connectorType)).filter((f) => !present.has(f.key)).map((f) => ({ ...f })),
      ]
    }
    const at = now()
    const c: StoredConnector = {
      detail: {
        id,
        name: body.name,
        description: body.description ?? '',
        connectorType: body.connectorType,
        endpoint: body.endpoint ?? '',
        status: 'draft',
        readiness: { hasValidEndpoint: false, missingRequiredCount: 0, blankKeyCount: 0, duplicateKeyCount: 0 },
        parameterCount: 0,
        scriptCount: 0,
        downloads30d: 0,
        currentVersion: 0,
        createdBy: { id: user.id, username },
        updatedBy: { id: user.id, username },
        createdAt: at,
        updatedAt: at,
        parameters: [],
        scripts: toScripts(body.scripts ?? [], []),
      },
      params: toParams(input, []).params,
      versions: [],
      events: [],
      deleted: false,
      importKey,
      downloads: [],
    }
    recompute(c)
    addVersion(c, username, kind, [])
    connectors.set(id, c)
    return c
  }

  function timeline(c: StoredConnector): TimelineEntry[] {
    const versions: TimelineEntry[] = c.versions.map((v) => ({
      kind: 'version',
      at: v.createdAt,
      user: v.createdBy.username,
      action: v.summary,
      version: v.version,
      changeKind: v.changeKind,
      changedFields: v.changedFields,
      changeNote: v.changeNote,
      archived: v.archived,
    }))
    return [...versions, ...c.events].sort((a, b) => b.at.localeCompare(a.at))
  }

  const live = () => [...connectors.values()].filter((c) => !c.deleted)

  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input.toString())
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body ? JSON.parse(init.body as string) : undefined
    const path = url.pathname
    requests.push({ method, path: path + url.search, body })

    const failure = failures.findIndex((f) => path.startsWith(f.prefix))
    if (failure !== -1) {
      const [f] = failures.splice(failure, 1)
      return json(f.status, { code: f.code, error: 'Injected failure' })
    }

    // ── auth ──
    if (path === '/api/auth/login' || path === '/api/auth/register') {
      const u = users.get(body.username)
      if (path.endsWith('register')) {
        if (u) return json(409, { code: 'username_taken', error: 'taken' })
        users.set(body.username, { id: users.size + 1, username: body.username, password: body.password })
        return json(201, { token: `token-${body.username}`, username: body.username })
      }
      if (!u || u.password !== body.password) return json(401, { code: 'invalid_credentials', error: 'bad' })
      return json(200, { token: `token-${body.username}`, username: body.username })
    }

    const user = userFor(init)
    if (!user) return json(401, { code: 'unauthorized', error: 'Missing token' })
    if (path === '/api/auth/me') return json(200, { username: user.username })

    // ── collection ──
    if (path === '/api/connectors' && method === 'GET') {
      const q = url.searchParams
      const search = q.get('search')?.toLowerCase()
      const type = q.get('type')
      const status = q.get('status')
      const matchesSearch = (c: StoredConnector) =>
        !search || `${c.detail.name} ${c.detail.description} ${c.detail.endpoint}`.toLowerCase().includes(search)
      const base = live().filter(matchesSearch)
      const items = base.filter((c) => (!type || c.detail.connectorType === type) && (!status || c.detail.status === status))
      const sort = q.get('sort') ?? 'updated_desc'
      items.sort((a, b) => {
        const [x, y] = [a.detail, b.detail]
        if (sort === 'name_asc') return x.name.toLowerCase().localeCompare(y.name.toLowerCase())
        if (sort === 'name_desc') return y.name.toLowerCase().localeCompare(x.name.toLowerCase())
        if (sort === 'updated_asc') return x.updatedAt.localeCompare(y.updatedAt)
        if (sort === 'created_desc') return y.createdAt.localeCompare(x.createdAt)
        return y.updatedAt.localeCompare(x.updatedAt)
      })
      const page = Number(q.get('page') ?? 1)
      const pageSize = Number(q.get('pageSize') ?? 20)
      const byType: Record<string, number> = {}
      for (const c of base.filter((c) => !status || c.detail.status === status)) {
        byType[c.detail.connectorType] = (byType[c.detail.connectorType] ?? 0) + 1
      }
      const byStatus = { ready: 0, draft: 0 }
      for (const c of base.filter((c) => !type || c.detail.connectorType === type)) byStatus[c.detail.status]++
      const res: ListResponse = {
        items: items.slice((page - 1) * pageSize, page * pageSize).map((c) => {
          const { parameters: _p, scripts: _s, ...summary } = c.detail
          const trend = Array.from({ length: 30 }, (_, i) => (i === 29 ? c.downloads.length : 0))
          return { ...summary, downloadsTrend: trend }
        }),
        total: items.length,
        page,
        pageSize,
        counts: { byType, byStatus },
      }
      return json(200, res)
    }
    if (path === '/api/connectors' && method === 'POST') {
      if (!body?.name?.trim()) return json(400, { code: 'validation_error', error: 'name: Name is required' })
      const bad = scriptError(body.scripts)
      if (bad) return json(400, { code: 'validation_error', error: bad })
      return json(201, create(body, user.username).detail)
    }
    if (path === '/api/connectors/import' && method === 'POST') {
      const imported: { importKey: string; id: string }[] = []
      const skipped: { importKey: string; id: string }[] = []
      for (const item of body.connectors) {
        const existing = [...connectors.values()].find((c) => c.importKey === item.id)
        if (existing) {
          skipped.push({ importKey: item.id, id: existing.detail.id })
          continue
        }
        const slug = (['rest_api', 'rss_atom', 'webhook', 'csv_file', 'custom'] as const).find(
          (s) => s === item.connectorType || toLabel(s) === item.connectorType,
        )
        const c = create(
          { ...item, name: item.name?.trim() || 'Imported connector', connectorType: slug ?? 'custom', parameters: item.parameters ?? [] },
          user.username,
          'import',
          item.id,
        )
        imported.push({ importKey: item.id, id: c.detail.id })
      }
      return json(200, { imported, skipped })
    }
    if (path === '/api/metrics/downloads') {
      const all = live().flatMap((c) => c.downloads.map((d) => ({ ...d, connector: c })))
      const days = url.searchParams.get('range') === '7d' ? 7 : url.searchParams.get('range') === '90d' ? 90 : 30
      const top = live()
        .filter((c) => c.downloads.length)
        .sort((a, b) => b.downloads.length - a.downloads.length)
        .map((c) => ({
          id: c.detail.id,
          name: c.detail.name,
          connectorType: c.detail.connectorType,
          status: c.detail.status,
          downloads: c.downloads.length,
          uniqueUsers: new Set(c.downloads.map((d) => d.user)).size,
        }))
      const never = live().filter((c) => c.downloads.length === 0)
      return json(200, {
        range: url.searchParams.get('range') ?? '30d',
        timeZone: url.searchParams.get('tz') ?? 'UTC',
        total: all.length,
        previousTotal: 0,
        uniqueUsers: new Set(all.map((d) => d.user)).size,
        connectorsDownloaded: top.length,
        liveConnectors: live().length,
        medianPerConnector: 0,
        daily: Array.from({ length: days }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, count: i === days - 1 ? all.length : 0 })),
        previousDaily: Array.from({ length: days }, (_, i) => ({ date: `2025-12-${String(i + 1).padStart(2, '0')}`, count: 0 })),
        topConnectors: top,
        neverDownloaded: {
          total: never.length,
          items: never.slice(0, 10).map((c) => ({ id: c.detail.id, name: c.detail.name, status: c.detail.status })),
        },
      })
    }
    if (path === '/api/analytics/dataset') {
      return json(200, {
        connectors: live().map(({ detail: { scripts: _s, ...c }, ...rest }) => ({
          ...c,
          activity: timeline(rest as StoredConnector).map(({ user, action, at }) => ({ user, action, at })),
        })),
      })
    }

    // ── single connector ──
    const m = path.match(/^\/api\/connectors\/([^/]+)(?:\/(.*))?$/)
    const c = m ? connectors.get(m[1]) : undefined
    if (!m || !c || c.deleted) return json(404, { code: 'not_found', error: 'Connector not found' })
    const sub = m[2] ?? ''

    if (!sub && method === 'GET') return json(200, c.detail)
    if (!sub && method === 'PUT') {
      if (body.expectedVersion !== c.detail.currentVersion) {
        return json(409, { code: 'conflict', error: 'conflict', currentVersion: c.detail.currentVersion })
      }
      const bad = scriptError(body.scripts)
      if (bad) return json(400, { code: 'validation_error', error: bad })
      const before = JSON.stringify(configOf(c))
      const beforeCfg = configOf(c)
      const { params, rotated } = toParams(body.parameters, c.params)
      Object.assign(c.detail, {
        name: body.name,
        description: body.description,
        connectorType: body.connectorType,
        endpoint: body.endpoint,
      })
      c.params = params
      c.detail.scripts = toScripts(body.scripts ?? [], c.detail.scripts)
      recompute(c)
      for (const key of rotated) {
        c.events.push({ kind: 'event', at: now(), user: user.username, action: `Rotated secret "${key}"`, version: null })
      }
      if (JSON.stringify(configOf(c)) !== before) {
        const after = configOf(c)
        const fields = (['name', 'description', 'connectorType', 'endpoint', 'parameters', 'scripts'] as const).filter(
          (f) => JSON.stringify(beforeCfg[f]) !== JSON.stringify(after[f]),
        )
        addVersion(c, user.username, 'update', fields)
        c.versions[c.versions.length - 1].changeNote = body.changeNote ?? null
      }
      return json(200, c.detail)
    }
    if (!sub && method === 'DELETE') {
      c.deleted = true
      return json(204)
    }
    if (sub === 'versions') {
      return json(200, {
        items: [...c.versions].reverse().map(({ config: _c, ...v }) => v),
        nextBeforeVersion: null,
      })
    }
    const restoreMatch = sub.match(/^versions\/(\d+)\/restore$/)
    if (restoreMatch && method === 'POST') {
      if (body.expectedVersion !== c.detail.currentVersion) {
        return json(409, { code: 'conflict', error: 'conflict', currentVersion: c.detail.currentVersion })
      }
      const v = c.versions.find((x) => x.version === Number(restoreMatch[1]))
      if (!v) return json(404, { code: 'version_not_found', error: 'Version not found' })
      if (v.archived) return json(410, { code: 'version_archived', error: 'archived' })
      const cfg = v.config as ReturnType<typeof configOf>
      Object.assign(c.detail, { name: cfg.name, description: cfg.description, connectorType: cfg.connectorType, endpoint: cfg.endpoint })
      c.params = cfg.parameters.map((p) => ({ ...p, secret: c.params.find((x) => x.id === p.id)?.secret ?? null }))
      recompute(c)
      addVersion(c, user.username, 'restore', [], v.version)
      return json(200, c.detail)
    }
    if (sub === 'activity') return json(200, { items: timeline(c), nextBefore: null })

    // ── Milestone 4: packages ──
    const slug = c.detail.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || 'connector'
    const version = c.detail.currentVersion
    if (sub === 'package') {
      const readme = url.searchParams.get('readme') !== 'false'
      const files = [
        { path: 'connector.json', kind: 'manifest', size: 900 },
        { path: 'parameters.schema.json', kind: 'schema', size: 500 },
        { path: '.env.example', kind: 'env', size: 200 },
        ...(readme ? [{ path: 'README.md', kind: 'readme', size: 800 }] : []),
        ...c.detail.scripts.map((s) => ({ path: `scripts/${s.filename}`, kind: s.language, size: s.content.length })),
      ]
      const warnings = [
        ...(c.detail.readiness.hasValidEndpoint ? [] : [{ code: 'endpoint' }]),
        ...(c.detail.readiness.missingRequiredCount
          ? [{ code: 'required_missing', detail: c.params.filter((p) => p.required && !p.hasValue).map((p) => p.key).join(', ') }]
          : []),
      ]
      return json(200, {
        version,
        savedAt: c.detail.updatedAt,
        savedBy: c.detail.updatedBy.username,
        rootFolder: slug,
        filename: `${slug}-v${version}.zip`,
        files,
        totalSize: files.reduce((n, f) => n + f.size, 0),
        zipSize: 2048,
        status: warnings.length ? 'draft' : 'ready',
        warnings,
        secretKeys: c.params.filter((p) => p.type === 'secret').map((p) => p.key),
      })
    }
    if (sub === 'download.zip' || sub === 'download.json') {
      const format = sub === 'download.zip' ? 'zip' : 'json'
      c.downloads.push({ user: user.username, version, format, at: now() })
      c.events.push({ kind: 'event', at: now(), user: user.username, action: `${format === 'zip' ? 'Downloaded ZIP' : 'Exported connector.json'} (version ${version})`, version })
      recompute(c)
      const filename = format === 'zip' ? `${slug}-v${version}.zip` : `${slug}-v${version}.connector.json`
      return new Response(format === 'zip' ? new Uint8Array([80, 75, 5, 6]) : JSON.stringify({ schemaVersion: 1 }), {
        status: 200,
        headers: {
          'Content-Type': format === 'zip' ? 'application/zip' : 'application/json',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'X-Connector-Version': String(version),
        },
      })
    }

    // ── Milestone 5: metrics ──
    if (sub === 'metrics/downloads') {
      const range = url.searchParams.get('range') ?? '30d'
      const days = range === '7d' ? 7 : range === '90d' ? 90 : range === 'all' ? 60 : 30
      const d = c.downloads
      const last = d[d.length - 1]
      const versions = [...new Set(d.map((x) => x.version))].sort((a, b) => b - a)
      return json(200, {
        range,
        timeZone: url.searchParams.get('tz') ?? 'UTC',
        currentVersion: version,
        total: d.length,
        previousTotal: range === 'all' ? null : 0,
        uniqueUsers: new Set(d.map((x) => x.user)).size,
        onLatestVersion: d.length ? d.filter((x) => x.version === version).length / d.length : null,
        lastDownload: last ? { at: last.at, user: last.user, version: last.version, format: last.format } : null,
        daily: Array.from({ length: days }, (_, i) => ({ date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, count: i === days - 1 ? d.length : 0 })),
        byVersion: versions.map((v) => ({
          version: v,
          count: d.filter((x) => x.version === v).length,
          archived: c.versions.find((x) => x.version === v)?.archived ?? false,
        })),
        byFormat: { zip: d.filter((x) => x.format === 'zip').length, json: d.filter((x) => x.format === 'json').length },
        topUsers: [],
      })
    }
    if (sub === 'downloads') {
      return json(200, {
        items: [...c.downloads].reverse().map((x, i) => ({ id: i + 1, at: x.at, user: x.user, version: x.version, format: x.format, sizeBytes: 2048 })),
        nextBefore: null,
      })
    }
    if (sub === 'downloads.csv') {
      return new Response('downloaded_at,user,version,format,size_bytes\n', {
        status: 200,
        headers: { 'Content-Type': 'text/csv', 'Content-Disposition': `attachment; filename="downloads-${c.detail.id}.csv"` },
      })
    }

    return json(404, { code: 'not_found', error: 'No such endpoint' })
  })

  vi.stubGlobal('fetch', fetchMock)

  return {
    fetch: fetchMock,
    connectors,
    requests,
    seed: (input, username = usernames[0]) =>
      create({ connectorType: 'rest_api', ...input, parameters: input.parameters ?? [] }, username).detail,
    saveAs: (id, username, patch) => {
      const c = connectors.get(id)!
      const fields = Object.keys(patch)
      Object.assign(c.detail, patch)
      recompute(c)
      addVersion(c, username, 'update', fields)
    },
    archive: (id, version, downloadCount = 0) => {
      const v = connectors.get(id)!.versions.find((x) => x.version === version)!
      Object.assign(v, { archived: true, archivedAt: now(), downloadCount })
    },
    failNext: (prefix, status, code = 'internal_error') => failures.push({ prefix, status, code }),
    addDownloads: (id, downloads) => {
      const c = connectors.get(id)!
      for (const d of downloads) {
        c.downloads.push({ user: d.user ?? usernames[0], version: d.version ?? c.detail.currentVersion, format: d.format ?? 'zip', at: d.at ?? now() })
      }
      recompute(c)
    },
  }
}
