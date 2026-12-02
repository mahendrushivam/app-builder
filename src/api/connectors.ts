import { apiDownload, apiRequest } from './client'
import type {
  ActivityResponse,
  ConnectorDownloadMetrics,
  DownloadEvent,
  MetricsRange,
  PackagePreview,
  WorkspaceDownloadMetrics,
  ConnectorDetail,
  CreateConnectorInput,
  DatasetConnector,
  ImportResponse,
  LegacyConnectorInput,
  ListQuery,
  ListResponse,
  SaveConnectorInput,
  VersionsResponse,
} from './types'

export const connectorsApi = {
  list: (query: ListQuery, signal?: AbortSignal) =>
    apiRequest<ListResponse>('/api/connectors', { query: { ...query }, signal }),
  get: (id: string, signal?: AbortSignal) => apiRequest<ConnectorDetail>(`/api/connectors/${id}`, { signal }),
  create: (body: CreateConnectorInput) => apiRequest<ConnectorDetail>('/api/connectors', { method: 'POST', body }),
  save: (id: string, body: SaveConnectorInput) =>
    apiRequest<ConnectorDetail>(`/api/connectors/${id}`, { method: 'PUT', body }),
  remove: (id: string) => apiRequest<void>(`/api/connectors/${id}`, { method: 'DELETE' }),
  versions: (id: string, signal?: AbortSignal) =>
    apiRequest<VersionsResponse>(`/api/connectors/${id}/versions`, { query: { limit: 100 }, signal }),
  restore: (id: string, version: number, expectedVersion: number) =>
    apiRequest<ConnectorDetail>(`/api/connectors/${id}/versions/${version}/restore`, {
      method: 'POST',
      body: { expectedVersion },
    }),
  activity: (id: string, signal?: AbortSignal) =>
    apiRequest<ActivityResponse>(`/api/connectors/${id}/activity`, { query: { limit: 100 }, signal }),
  importLegacy: (connectors: LegacyConnectorInput[]) =>
    apiRequest<ImportResponse>('/api/connectors/import', { method: 'POST', body: { connectors } }),
  dataset: (signal?: AbortSignal) =>
    apiRequest<{ connectors: DatasetConnector[] }>('/api/analytics/dataset', { signal }),

  // Milestone 4: packages (downloads are recorded server-side on completion)
  packagePreview: (id: string, readme: boolean, signal?: AbortSignal) =>
    apiRequest<PackagePreview>(`/api/connectors/${id}/package`, { query: { readme }, signal }),
  downloadZip: (id: string, readme = true) =>
    apiDownload(`/api/connectors/${id}/download.zip`, { readme }, 'connector.zip'),
  downloadManifest: (id: string) =>
    apiDownload(`/api/connectors/${id}/download.json`, undefined, 'connector.json'),

  // Milestone 5: download metrics
  downloadMetrics: (id: string, range: MetricsRange, tz: string, signal?: AbortSignal) =>
    apiRequest<ConnectorDownloadMetrics>(`/api/connectors/${id}/metrics/downloads`, { query: { range, tz }, signal }),
  downloads: (id: string, limit = 10, signal?: AbortSignal) =>
    apiRequest<{ items: DownloadEvent[]; nextBefore: string | null }>(`/api/connectors/${id}/downloads`, {
      query: { limit },
      signal,
    }),
  downloadsCsv: (id: string) => apiDownload(`/api/connectors/${id}/downloads.csv`, undefined, 'downloads.csv'),
  workspaceMetrics: (range: MetricsRange, tz: string, signal?: AbortSignal) =>
    apiRequest<WorkspaceDownloadMetrics>('/api/metrics/downloads', { query: { range, tz }, signal }),
}

/** The viewer's IANA time zone (download metrics use calendar days in it). */
export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}
