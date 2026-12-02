// Wire types for the connectors API (server/src/services/connectors.ts).
// Dates arrive as ISO strings.

export type ConnectorTypeSlug = 'rest_api' | 'rss_atom' | 'webhook' | 'csv_file' | 'custom'
export type ParameterType = 'string' | 'number' | 'boolean' | 'secret'
export type ConnectorStatus = 'ready' | 'draft'
export type ChangeKind = 'create' | 'update' | 'restore' | 'import'
export type ScriptLanguage = 'python' | 'javascript'

export interface ConnectorScript {
  id: string
  filename: string
  language: ScriptLanguage
  content: string
}

export interface UserRef {
  id: number
  username: string
}

export interface ApiParameter {
  id: string
  key: string
  type: ParameterType
  required: boolean
  /** Always null for secrets: they're write-only. */
  value: string | null
  hasValue: boolean
}

export interface ConnectorSummary {
  id: string
  name: string
  description: string
  connectorType: ConnectorTypeSlug
  endpoint: string
  status: ConnectorStatus
  readiness: {
    hasValidEndpoint: boolean
    missingRequiredCount: number
    blankKeyCount: number
    duplicateKeyCount: number
  }
  parameterCount: number
  scriptCount: number
  /** Downloads in the last 30 calendar days (viewer's time zone). */
  downloads30d: number
  currentVersion: number
  createdBy: UserRef
  updatedBy: UserRef
  createdAt: string
  updatedAt: string
}

export interface ConnectorDetail extends ConnectorSummary {
  parameters: ApiParameter[]
  scripts: ConnectorScript[]
}

/** List rows also carry a 30-day daily download series for the sparkline. */
export interface ConnectorListItem extends ConnectorSummary {
  downloadsTrend: number[]
}

export type SortOption = 'updated_desc' | 'updated_asc' | 'name_asc' | 'name_desc' | 'created_desc' | 'downloads_desc'

export interface ListQuery {
  search?: string
  type?: ConnectorTypeSlug
  status?: ConnectorStatus
  sort?: SortOption
  page?: number
  pageSize?: number
  tz?: string
}

export interface ListResponse {
  items: ConnectorListItem[]
  total: number
  page: number
  pageSize: number
  counts: {
    byType: Partial<Record<ConnectorTypeSlug, number>>
    byStatus: Record<ConnectorStatus, number>
  }
}

/** Secret values: omit → keep stored value; string → set; null → clear. */
export interface ParameterInput {
  id?: string
  key: string
  type: ParameterType
  required: boolean
  value?: string | null
}

export interface ScriptInput {
  id?: string
  filename: string
  language: ScriptLanguage
  content: string
}

export interface ConnectorConfigInput {
  name: string
  description: string
  connectorType: ConnectorTypeSlug
  endpoint: string
  parameters: ParameterInput[]
  scripts: ScriptInput[]
}

export interface CreateConnectorInput extends ConnectorConfigInput {
  applyPreset?: boolean
}

export interface SaveConnectorInput extends ConnectorConfigInput {
  expectedVersion: number
  changeNote?: string
}

export interface VersionSummary {
  version: number
  parentVersion: number | null
  changeKind: ChangeKind
  restoredFromVersion: number | null
  changedFields: string[]
  changeNote: string | null
  summary: string
  configHash: string
  createdBy: UserRef
  createdAt: string
  archived: boolean
  archivedAt: string | null
  downloadCount: number
}

export interface VersionsResponse {
  items: VersionSummary[]
  nextBeforeVersion: number | null
}

export interface TimelineEntry {
  kind: 'version' | 'event'
  at: string
  user: string
  action: string
  version: number | null
  changeKind?: ChangeKind
  changedFields?: string[]
  changeNote?: string | null
  archived?: boolean
}

export interface ActivityResponse {
  items: TimelineEntry[]
  nextBefore: string | null
}

export interface LegacyConnectorInput {
  id: string
  name?: string
  description?: string
  connectorType?: string
  endpoint?: string
  parameters?: { id?: string; key: string; value?: string | null; type: ParameterType; required: boolean }[]
}

export interface ImportResponse {
  imported: { importKey: string; id: string }[]
  skipped: { importKey: string; id: string }[]
}

export interface DatasetConnector extends ConnectorSummary {
  parameters: ApiParameter[]
  activity: { user: string; action: string; at: string }[]
}

// ── Milestone 4: packages ───────────────────────────────────────────────────

export interface PackageWarning {
  code: 'endpoint' | 'required_missing' | 'blank_keys' | 'duplicate_keys'
  detail?: string
}

export interface PackagePreview {
  version: number
  savedAt: string
  savedBy: string
  rootFolder: string
  filename: string
  files: { path: string; kind: string; size: number }[]
  totalSize: number
  zipSize: number
  status: ConnectorStatus
  warnings: PackageWarning[]
  secretKeys: string[]
}

// ── Milestone 5: download metrics ───────────────────────────────────────────

export type MetricsRange = '7d' | '30d' | '90d' | 'all'

export interface DailyCount {
  date: string
  count: number
}

export interface ConnectorDownloadMetrics {
  range: MetricsRange
  timeZone: string
  currentVersion: number
  total: number
  previousTotal: number | null
  uniqueUsers: number
  onLatestVersion: number | null
  lastDownload: { at: string; user: string; version: number; format: 'zip' | 'json' } | null
  daily: DailyCount[]
  byVersion: { version: number; count: number; archived: boolean }[]
  byFormat: { zip: number; json: number }
  topUsers: { username: string; count: number }[]
}

export interface DownloadEvent {
  id: number
  at: string
  user: string
  version: number
  format: 'zip' | 'json'
  sizeBytes: number
}

export interface WorkspaceDownloadMetrics {
  range: MetricsRange
  timeZone: string
  total: number
  previousTotal: number | null
  uniqueUsers: number
  connectorsDownloaded: number
  liveConnectors: number
  medianPerConnector: number
  daily: DailyCount[]
  previousDaily: DailyCount[] | null
  topConnectors: {
    id: string
    name: string
    connectorType: ConnectorTypeSlug
    status: ConnectorStatus
    downloads: number
    uniqueUsers: number
  }[]
  neverDownloaded: { total: number; items: { id: string; name: string; status: ConnectorStatus }[] }
}
