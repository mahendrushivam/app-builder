import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { connectorsApi, viewerTimeZone } from './connectors'
import type {
  ConnectorDetail,
  CreateConnectorInput,
  LegacyConnectorInput,
  ListQuery,
  MetricsRange,
  SaveConnectorInput,
} from './types'

export const connectorKeys = {
  all: ['connectors'] as const,
  list: (q: ListQuery) => ['connectors', 'list', q] as const,
  detail: (id: string) => ['connectors', 'detail', id] as const,
  versions: (id: string) => ['connectors', 'versions', id] as const,
  activity: (id: string) => ['connectors', 'activity', id] as const,
  dataset: ['connectors', 'dataset'] as const,
}

export function useConnectorList(query: ListQuery) {
  return useQuery({
    queryKey: connectorKeys.list(query),
    queryFn: ({ signal }) => connectorsApi.list({ ...query, tz: viewerTimeZone() }, signal),
    // Keep the current page visible while the next search/filter loads.
    placeholderData: keepPreviousData,
  })
}

/**
 * The connector being edited. Not refetched in the background: the editor
 * keeps its own baseline, and concurrent changes surface as a 409 on save.
 */
export function useConnector(id: string) {
  return useQuery({
    queryKey: connectorKeys.detail(id),
    queryFn: ({ signal }) => connectorsApi.get(id, signal),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })
}

export function useVersions(id: string) {
  return useQuery({ queryKey: connectorKeys.versions(id), queryFn: ({ signal }) => connectorsApi.versions(id, signal) })
}

export function useActivity(id: string) {
  return useQuery({ queryKey: connectorKeys.activity(id), queryFn: ({ signal }) => connectorsApi.activity(id, signal) })
}

export function useAnalyticsDataset() {
  return useQuery({ queryKey: connectorKeys.dataset, queryFn: ({ signal }) => connectorsApi.dataset(signal) })
}

/** After any write: fresh lists/analytics, and the returned connector cached. */
function useAfterWrite() {
  const client = useQueryClient()
  return (connector?: ConnectorDetail) => {
    if (connector) client.setQueryData(connectorKeys.detail(connector.id), connector)
    void client.invalidateQueries({
      predicate: (q) => q.queryKey[0] === 'connectors' && q.queryKey[1] !== 'detail',
    })
  }
}

export function useCreateConnector() {
  const afterWrite = useAfterWrite()
  return useMutation({
    mutationFn: (input: CreateConnectorInput) => connectorsApi.create(input),
    onSuccess: afterWrite,
  })
}

export function useSaveConnector(id: string) {
  const afterWrite = useAfterWrite()
  return useMutation({
    mutationFn: (input: SaveConnectorInput) => connectorsApi.save(id, input),
    onSuccess: afterWrite,
  })
}

export function useRestoreVersion(id: string) {
  const afterWrite = useAfterWrite()
  return useMutation({
    mutationFn: ({ version, expectedVersion }: { version: number; expectedVersion: number }) =>
      connectorsApi.restore(id, version, expectedVersion),
    onSuccess: afterWrite,
  })
}

export function useDeleteConnector() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => connectorsApi.remove(id),
    onSuccess: (_data, id) => {
      client.removeQueries({ queryKey: connectorKeys.detail(id) })
      void client.invalidateQueries({ queryKey: connectorKeys.all })
    },
  })
}

export function useImportLegacy() {
  const afterWrite = useAfterWrite()
  return useMutation({
    mutationFn: (connectors: LegacyConnectorInput[]) => connectorsApi.importLegacy(connectors),
    onSuccess: () => afterWrite(),
  })
}

// ── Milestone 5: download metrics ───────────────────────────────────────────

export const metricsKeys = {
  connector: (id: string, range: MetricsRange) => ['metrics', 'connector', id, range] as const,
  recent: (id: string) => ['metrics', 'recent', id] as const,
  workspace: (range: MetricsRange) => ['metrics', 'workspace', range] as const,
}

export function useDownloadMetrics(id: string, range: MetricsRange) {
  return useQuery({
    queryKey: metricsKeys.connector(id, range),
    queryFn: ({ signal }) => connectorsApi.downloadMetrics(id, range, viewerTimeZone(), signal),
    placeholderData: keepPreviousData,
  })
}

export function useRecentDownloads(id: string) {
  return useQuery({ queryKey: metricsKeys.recent(id), queryFn: ({ signal }) => connectorsApi.downloads(id, 10, signal) })
}

export function useWorkspaceMetrics(range: MetricsRange) {
  return useQuery({
    queryKey: metricsKeys.workspace(range),
    queryFn: ({ signal }) => connectorsApi.workspaceMetrics(range, viewerTimeZone(), signal),
    placeholderData: keepPreviousData,
  })
}
