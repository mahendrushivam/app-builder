import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Menu,
  Select,
  Skeleton,
  Sparkline,
  StatTile,
  Table,
  useToast,
} from '../ui'
import type { TableColumn } from '../ui'
import CreateConnectorDialog from '../components/CreateConnectorDialog.tsx'
import MigrationBanner from '../components/MigrationBanner.tsx'
import {
  connectorKeys,
  useConnectorList,
  useDeleteConnector,
  useImportLegacy,
  useWorkspaceMetrics,
} from '../api/queries'
import { connectorsApi } from '../api/connectors'
import { TYPE_LABELS, TYPE_SLUGS, toLabel } from '../api/connectorTypes'
import { toFeedApp, toLegacyInput } from '../api/mappers'
import type { ConnectorListItem, ConnectorStatus, ConnectorTypeSlug, ListQuery, SortOption } from '../api/types'
import { downloadCSV, downloadJSON, readFileText, redactSecrets, saveBlob } from '../download'
import { deltaDetail } from '../lib/metricsFormat'
import { formatRelative } from '../lib/relativeTime'
import { makeId } from '../storage'
import type { FeedApp } from '../types'

const PAGE_SIZE = 20
const SORTS: SortOption[] = ['updated_desc', 'downloads_desc', 'updated_asc', 'name_asc', 'name_desc', 'created_desc']

/** List state lives in the URL so views are shareable and Back works. */
function readQuery(params: URLSearchParams): ListQuery {
  const type = params.get('type') as ConnectorTypeSlug | null
  const status = params.get('status') as ConnectorStatus | null
  const sort = params.get('sort') as SortOption | null
  const page = Number(params.get('page'))
  return {
    search: params.get('q') || undefined,
    type: type && TYPE_SLUGS.includes(type) ? type : undefined,
    status: status === 'ready' || status === 'draft' ? status : undefined,
    sort: sort && SORTS.includes(sort) ? sort : 'updated_desc',
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: PAGE_SIZE,
  }
}

export default function DashboardPage() {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [params, setParams] = useSearchParams()
  const query = readQuery(params)
  const list = useConnectorList(query)
  const workspace = useWorkspaceMetrics('30d')
  const deleteConnector = useDeleteConnector()
  const importLegacy = useImportLegacy()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [creating, setCreating] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<ConnectorListItem | null>(null)
  const [searchText, setSearchText] = useState(query.search ?? '')

  function updateParams(patch: Record<string, string | undefined>, resetPage = true) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    if (resetPage) next.delete('page')
    setParams(next, { replace: true })
  }

  // Debounced server-side search: typing updates ?q= 250 ms after the last key.
  const urlSearch = params.get('q') ?? ''
  const updateParamsRef = useRef(updateParams)
  updateParamsRef.current = updateParams
  useEffect(() => {
    if (searchText.trim() === urlSearch) return
    const timer = setTimeout(() => updateParamsRef.current({ q: searchText.trim() || undefined }), 250)
    return () => clearTimeout(timer)
  }, [searchText, urlSearch])
  // …and the box follows the URL when it changes from outside (Back, Clear filters).
  useEffect(() => {
    setSearchText((text) => (text.trim() === urlSearch ? text : urlSearch))
  }, [urlSearch])

  // "/" focuses search (when not typing elsewhere).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const data = list.data
  const filtered = Boolean(query.search || query.type || query.status)
  const typeTotal = data ? Object.values(data.counts.byType).reduce((a, b) => a + (b ?? 0), 0) : 0

  async function loadAll(): Promise<FeedApp[]> {
    const dataset = await queryClient.fetchQuery({
      queryKey: connectorKeys.dataset,
      queryFn: () => connectorsApi.dataset(),
    })
    return dataset.connectors.map(toFeedApp)
  }

  async function handleExportJSON() {
    try {
      downloadJSON('app-builder-export.json', (await loadAll()).map(redactSecrets))
      notify(t('dashboard.toasts.exportedJson'))
    } catch {
      notify(t('apiErrors.network_error'), { tone: 'error' })
    }
  }

  async function handleExportCSV() {
    try {
      const rows = (await loadAll()).map((a) => ({
        id: a.id,
        name: a.name,
        connectorType: a.connectorType,
        endpoint: a.endpoint,
        parameterCount: a.parameters.length,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      }))
      downloadCSV('app-builder-export.csv', rows)
      notify(t('dashboard.toasts.exportedCsv'))
    } catch {
      notify(t('apiErrors.network_error'), { tone: 'error' })
    }
  }

  /** Quick download from the row menu (no preview); recorded by the server. */
  async function handleDownload(c: ConnectorListItem, format: 'zip' | 'json') {
    try {
      const file = format === 'zip' ? await connectorsApi.downloadZip(c.id) : await connectorsApi.downloadManifest(c.id)
      saveBlob(file.filename, file.blob)
      notify(t('download.done', { filename: file.filename }))
      void queryClient.invalidateQueries({ queryKey: connectorKeys.all })
      void queryClient.invalidateQueries({ queryKey: ['metrics'] })
    } catch {
      notify(t('download.failed'), { tone: 'error' })
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await readFileText(file))
      const items: Partial<FeedApp>[] = Array.isArray(parsed) ? parsed : [parsed]
      const result = await importLegacy.mutateAsync(
        items.map((item) => toLegacyInput({ ...item, id: typeof item.id === 'string' ? item.id : makeId() })),
      )
      notify(
        t('dashboard.toasts.imported', { count: result.imported.length }) +
          (result.skipped.length ? ` ${t('migration.skipped', { count: result.skipped.length })}` : ''),
      )
    } catch {
      notify(t('dashboard.toasts.importFailed'), { tone: 'error' })
    }
  }

  async function handleDelete() {
    if (!pendingDelete) return
    const target = pendingDelete
    setPendingDelete(null)
    try {
      await deleteConnector.mutateAsync(target.id)
      notify(t('dashboard.toasts.deleted'))
    } catch {
      notify(t('apiErrors.delete_failed'), { tone: 'error' })
    }
  }

  function draftReason(c: ConnectorListItem): string {
    const r = c.readiness
    if (!r.hasValidEndpoint) return t('dashboard.draftReasons.endpoint')
    if (r.missingRequiredCount) return t('dashboard.draftReasons.required', { count: r.missingRequiredCount })
    if (r.duplicateKeyCount) return t('dashboard.draftReasons.duplicates')
    return t('dashboard.draftReasons.blankKey')
  }

  const columns: TableColumn<ConnectorListItem>[] = [
    {
      key: 'name',
      header: t('dashboard.columns.name'),
      render: (c) => (
        <div className="name-cell">
          <span className="name-cell-title">{c.name}</span>
          {c.description && <span className="name-cell-description">{c.description}</span>}
        </div>
      ),
    },
    { key: 'type', header: t('dashboard.columns.type'), render: (c) => <Badge>{toLabel(c.connectorType)}</Badge> },
    {
      key: 'status',
      header: t('dashboard.columns.status'),
      render: (c) =>
        c.status === 'ready' ? (
          <Badge dot tone="success">{t('status.ready')}</Badge>
        ) : (
          <div className="status-cell">
            <Badge dot tone="warning">{t('status.draft')}</Badge>
            <span className="status-reason">{draftReason(c)}</span>
          </div>
        ),
    },
    {
      key: 'endpoint',
      header: t('dashboard.columns.endpoint'),
      render: (c) => (c.endpoint ? <span className="endpoint-cell">{c.endpoint}</span> : <span className="muted">—</span>),
    },
    { key: 'params', header: t('dashboard.columns.parameters'), align: 'center', render: (c) => c.parameterCount },
    {
      key: 'downloads',
      header: t('dashboard.columns.downloads'),
      render: (c) => (
        <div className="downloads-cell">
          <span className="downloads-cell-count">{c.downloads30d}</span>
          {c.downloads30d > 0 ? (
            <Sparkline values={c.downloadsTrend} label={t('dashboard.trendLabel', { count: c.downloads30d })} />
          ) : (
            <span className="muted">{t('dashboard.noDownloads')}</span>
          )}
        </div>
      ),
    },
    {
      key: 'version',
      header: t('dashboard.columns.version'),
      align: 'center',
      render: (c) => <span className="version-chip">v{c.currentVersion}</span>,
    },
    {
      key: 'updatedAt',
      header: t('dashboard.columns.updated'),
      render: (c) => (
        <div className="updated-cell" title={new Date(c.updatedAt).toLocaleString(i18n.language)}>
          <span>{formatRelative(c.updatedAt, i18n.language)}</span>
          <span className="muted">{t('dashboard.updatedBy', { user: c.updatedBy.username })}</span>
        </div>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      toggleable: false,
      render: (c) => (
        <Menu
          label="⋯"
          ariaLabel={t('dashboard.rowActions', { name: c.name })}
          triggerClassName="btn btn-ghost btn-icon"
          items={[
            { key: 'open', label: t('dashboard.open'), icon: '→', onSelect: () => navigate(`/connectors/${c.id}`) },
            { key: 'zip', label: t('download.button'), icon: '⬇', onSelect: () => void handleDownload(c, 'zip') },
            { key: 'export', label: t('download.exportManifest'), icon: '{ }', onSelect: () => void handleDownload(c, 'json') },
            { key: 'delete', label: t('dashboard.delete'), icon: '✕', danger: true, onSelect: () => setPendingDelete(c) },
          ]}
        />
      ),
    },
  ]

  const typeChips = (
    <div className="type-chips" role="group" aria-label={t('dashboard.filterByType')}>
      <button
        type="button"
        className={`chip ${!query.type ? 'chip-on' : ''}`}
        aria-pressed={!query.type}
        onClick={() => updateParams({ type: undefined })}
      >
        {t('dashboard.allTypes')} <b>{typeTotal}</b>
      </button>
      {TYPE_SLUGS.map((slug) => (
        <button
          key={slug}
          type="button"
          className={`chip ${query.type === slug ? 'chip-on' : ''}`}
          aria-pressed={query.type === slug}
          onClick={() => updateParams({ type: query.type === slug ? undefined : slug })}
        >
          {TYPE_LABELS[slug]} <b>{data?.counts.byType[slug] ?? 0}</b>
        </button>
      ))}
    </div>
  )

  const workspaceDelta = workspace.data
    ? deltaDetail(t, workspace.data.total, workspace.data.previousTotal, '30d')
    : null

  const pageCount = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1
  const from = data && data.total > 0 ? (query.page! - 1) * PAGE_SIZE + 1 : 0
  const to = data ? Math.min(query.page! * PAGE_SIZE, data.total) : 0

  return (
    <div className="dashboard">
      <MigrationBanner />

      <div className="page-header">
        <div>
          <h2>{t('dashboard.title')}</h2>
          {data && data.total > 0 && (
            <p className="page-subtitle">
              {t('dashboard.summary', {
                count: data.counts.byStatus.ready + data.counts.byStatus.draft,
                ready: data.counts.byStatus.ready,
                drafts: data.counts.byStatus.draft,
              })}
            </p>
          )}
        </div>
        <div className="page-header-actions">
          <Menu
            label={<>{t('dashboard.importExport')} ▾</>}
            items={[
              { key: 'export-json', label: t('dashboard.exportJson'), icon: '⬇', onSelect: () => void handleExportJSON() },
              { key: 'export-csv', label: t('dashboard.exportCsv'), icon: '⬇', onSelect: () => void handleExportCSV() },
              { key: 'import', label: t('dashboard.importJson'), icon: '⬆', onSelect: () => fileInputRef.current?.click() },
            ]}
          />
          <Button variant="primary" onClick={() => setCreating(true)}>
            {t('dashboard.newApp')}
          </Button>
        </div>
      </div>

      {workspace.data && workspace.data.liveConnectors > 0 && (
        <div className="stat-tiles stat-tiles-compact" aria-label={t('dashboard.statsLabel')} role="group">
          <StatTile label={t('dashboard.stats.connectors')} value={workspace.data.liveConnectors} />
          <StatTile
            label={t('dashboard.stats.downloads30d')}
            value={workspace.data.total}
            detail={workspaceDelta?.text}
            tone={workspaceDelta?.tone}
          />
          <StatTile label={t('dashboard.stats.uniqueDownloaders')} value={workspace.data.uniqueUsers} />
          <StatTile
            label={t('dashboard.stats.mostDownloaded')}
            value={
              <span className="stat-tile-text">{workspace.data.topConnectors[0]?.name ?? t('dashboard.stats.none')}</span>
            }
            detail={
              workspace.data.topConnectors[0]
                ? t('dashboard.stats.mostDownloadedDetail', { count: workspace.data.topConnectors[0].downloads })
                : undefined
            }
          />
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json"
        hidden
        data-testid="import-file"
        onChange={(e) => void handleFileChange(e)}
      />

      <div className="list-toolbar">
        <div className="list-search">
          <Input
            ref={searchRef}
            type="search"
            aria-label={t('dashboard.searchLabel')}
            placeholder={t('dashboard.searchPlaceholder')}
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
          <kbd aria-hidden="true">/</kbd>
        </div>
        <div className="list-selects">
          <Select
            aria-label={t('dashboard.filterByStatus')}
            value={query.status ?? ''}
            onChange={(e) => updateParams({ status: e.target.value || undefined })}
          >
            <option value="">{t('dashboard.anyStatus')}</option>
            <option value="ready">{t('status.ready')}</option>
            <option value="draft">{t('status.draft')}</option>
          </Select>
          <Select
            aria-label={t('dashboard.sortLabel')}
            value={query.sort}
            onChange={(e) => updateParams({ sort: e.target.value === 'updated_desc' ? undefined : e.target.value })}
          >
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {t(`dashboard.sorts.${s}`)}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {list.isPending ? (
        <Skeleton label={t('dashboard.loading')} />
      ) : list.isError ? (
        <ErrorState
          title={t('dashboard.loadError')}
          description={t('dashboard.loadErrorDescription')}
          retryLabel={t('common.retry')}
          onRetry={() => void list.refetch()}
        />
      ) : data!.total === 0 && !filtered ? (
        <EmptyState
          title={t('dashboard.empty.title')}
          description={t('dashboard.empty.description')}
          actions={
            <>
              <Button onClick={() => fileInputRef.current?.click()}>{t('dashboard.importJson')}</Button>
              <Button variant="primary" onClick={() => setCreating(true)}>
                {t('dashboard.newApp')}
              </Button>
            </>
          }
        />
      ) : (
        <>
          <Table
            columns={columns}
            rows={data!.items}
            rowKey={(c) => c.id}
            onRowClick={(c) => navigate(`/connectors/${c.id}`)}
            storageKey="dashboard-apps"
            columnsLabel={t('common.columns')}
            toolbarExtra={typeChips}
            mobileCards
            emptyMessage={
              // Filters stay visible; the full empty state is only for an empty workspace.
              <div className="no-match">
                <strong>{t('dashboard.noMatch.title')}</strong>
                <span>{t('dashboard.noMatch.description')}</span>
                <Button
                  size="sm"
                  onClick={() => {
                    setSearchText('')
                    setParams(new URLSearchParams(), { replace: true })
                  }}
                >
                  {t('dashboard.noMatch.clear')}
                </Button>
              </div>
            }
          />
          {data!.total > 0 && (
            <nav className="pagination" aria-label={t('dashboard.pagination')}>
            <span className="muted">{t('dashboard.showing', { from, to, total: data!.total })}</span>
            <Button
              size="sm"
              disabled={query.page! <= 1}
              onClick={() => updateParams({ page: String(query.page! - 1) }, false)}
            >
              ← {t('dashboard.previous')}
            </Button>
            <span aria-current="page">{t('dashboard.pageOf', { page: query.page, pages: pageCount })}</span>
            <Button
              size="sm"
              disabled={query.page! >= pageCount}
              onClick={() => updateParams({ page: String(query.page! + 1) }, false)}
            >
              {t('dashboard.next')} →
            </Button>
          </nav>
          )}
        </>
      )}

      <CreateConnectorDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(c) => {
          setCreating(false)
          notify(t('createConnector.created', { name: c.name }))
          navigate(`/connectors/${c.id}`)
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        tone="danger"
        title={t('dashboard.deleteTitle', { name: pendingDelete?.name ?? '' })}
        message={t('dashboard.deleteMessage')}
        confirmLabel={t('dashboard.deleteConfirmButton')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void handleDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  )
}
