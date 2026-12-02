import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import AppEditor from '../components/AppEditor.tsx'
import ActivityLog from '../components/ActivityLog.tsx'
import ReadinessPanel from '../components/ReadinessPanel.tsx'
import UnsavedChangesDialog from '../components/UnsavedChangesDialog.tsx'
import VersionsPanel from '../components/VersionsPanel.tsx'
import ScriptsPanel from '../components/ScriptsPanel.tsx'
import DownloadDialog from '../components/DownloadDialog.tsx'
import { Badge, Button, ConfirmDialog, ErrorState, Menu, Skeleton, SplitButton, TabPanel, Tabs, useToast } from '../ui'
import { ApiError } from '../api/client'
import { connectorsApi } from '../api/connectors'
import { toLabel } from '../api/connectorTypes'
import { toConfigInput, toDraft } from '../api/mappers'
import {
  connectorKeys,
  useActivity,
  useDownloadMetrics,
  useConnector,
  useDeleteConnector,
  useRestoreVersion,
  useSaveConnector,
} from '../api/queries'
import type { ConnectorDetail } from '../api/types'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import { changedFields } from '../lib/connectorChanges'
import type { ConnectorDraft } from '../lib/connectorChanges'
import { formatRelative } from '../lib/relativeTime'
import { saveBlob } from '../download'
import { scriptProblems } from '../lib/scripts'
import type { ConnectorType } from '../types'

// Charts (recharts) load only when the Downloads tab is opened.
const DownloadsPanel = lazy(() => import('../components/DownloadsPanel.tsx'))

const CONNECTOR_TYPES: ConnectorType[] = ['REST API', 'RSS / Atom', 'Webhook', 'CSV / File', 'Custom']
const TABS = ['configuration', 'scripts', 'versions', 'downloads', 'activity'] as const
type TabId = (typeof TABS)[number]

export default function AppDetailPage() {
  const { t } = useTranslation()
  const { id = '' } = useParams<{ id: string }>()
  const connector = useConnector(id)

  if (connector.isPending) return <Skeleton rows={6} label={t('appDetail.loading')} />
  if (connector.isError) {
    if (connector.error instanceof ApiError && connector.error.status === 404) return <Navigate to="/" replace />
    return (
      <ErrorState
        title={t('appDetail.loadError')}
        retryLabel={t('common.retry')}
        onRetry={() => void connector.refetch()}
      />
    )
  }
  // Keyed by id: opening another connector starts from a fresh draft.
  return <ConnectorEditor key={connector.data.id} initial={connector.data} />
}

function ConnectorEditor({ initial }: { initial: ConnectorDetail }) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const id = initial.id

  // `baseline` is the server version the draft is based on; its
  // currentVersion is the optimistic-concurrency token sent on save.
  const [baseline, setBaseline] = useState(initial)
  const [draft, setDraft] = useState<ConnectorDraft>(() => toDraft(initial))
  const [conflictVersion, setConflictVersion] = useState<number | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleted, setDeleted] = useState(false)
  const [downloadOpen, setDownloadOpen] = useState(false)

  const save = useSaveConnector(id)
  const restore = useRestoreVersion(id)
  const remove = useDeleteConnector()
  const activity = useActivity(id)
  const downloads30d = useDownloadMetrics(id, '30d')

  const changes = changedFields(toDraft(baseline), draft)
  const dirty = changes.length > 0
  const blocker = useUnsavedChangesGuard(dirty && !deleted)

  const tabParam = searchParams.get('tab')
  const activeTab: TabId = TABS.includes(tabParam as TabId) ? (tabParam as TabId) : 'configuration'

  function adopt(updated: ConnectorDetail) {
    setBaseline(updated)
    setDraft(toDraft(updated))
    setConflictVersion(null)
  }

  function handleWriteError(err: unknown) {
    if (err instanceof ApiError && err.code === 'conflict') {
      setConflictVersion(Number(err.body.currentVersion))
      notify(t('appDetail.conflictToast'), { tone: 'error' })
    } else if (err instanceof ApiError) {
      notify(t(`apiErrors.${err.code}`, { defaultValue: err.message }), { tone: 'error' })
    } else {
      notify(t('apiErrors.network_error'), { tone: 'error' })
    }
  }

  async function saveNow(): Promise<boolean> {
    if (!dirty) return true
    if (!draft.name.trim()) {
      notify(t('appDetail.nameRequired'), { tone: 'error' })
      return false
    }
    if (scriptProblems(draft.scripts).size > 0) {
      notify(t('scripts.fixBeforeSaving'), { tone: 'error' })
      selectTab('scripts')
      return false
    }
    try {
      const updated = await save.mutateAsync({ ...toConfigInput(draft), expectedVersion: baseline.currentVersion })
      adopt(updated)
      notify(
        updated.currentVersion > baseline.currentVersion
          ? t('appDetail.savedAsVersion', { version: updated.currentVersion })
          : t('appDetail.savedToast'),
      )
      return true
    } catch (err) {
      handleWriteError(err)
      return false
    }
  }

  // Ctrl/Cmd+S saves while there are unsaved changes.
  const saveRef = useRef(saveNow)
  saveRef.current = saveNow
  useEffect(() => {
    if (!dirty) return
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void saveRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [dirty])

  // After a delete, leave once the guard is off (deleted ⇒ not "dirty").
  useEffect(() => {
    if (deleted) navigate('/', { replace: true })
  }, [deleted, navigate])

  async function reloadLatest() {
    try {
      adopt(await queryClient.fetchQuery({ queryKey: connectorKeys.detail(id), queryFn: () => connectorsApi.get(id), staleTime: 0 }))
      notify(t('appDetail.reloaded'), { tone: 'info' })
    } catch (err) {
      handleWriteError(err)
    }
  }

  async function handleRestore(version: number) {
    try {
      const updated = await restore.mutateAsync({ version, expectedVersion: baseline.currentVersion })
      adopt(updated)
      notify(t('versions.restored', { version, next: updated.currentVersion }))
    } catch (err) {
      handleWriteError(err)
    }
  }

  async function handleDelete() {
    setConfirmDelete(false)
    try {
      await remove.mutateAsync(id)
      notify(t('dashboard.toasts.deleted'))
      setDeleted(true)
    } catch (err) {
      handleWriteError(err)
    }
  }

  async function handleExportManifest() {
    try {
      const file = await connectorsApi.downloadManifest(id)
      saveBlob(file.filename, file.blob)
      notify(t('download.done', { filename: file.filename }))
      void queryClient.invalidateQueries({ queryKey: ['metrics'] })
      void activity.refetch()
    } catch (err) {
      handleWriteError(err)
    }
  }

  function selectTab(tab: string) {
    setSearchParams(tab === 'configuration' ? {} : { tab }, { replace: true })
  }

  return (
    <div className="app-detail">
      <nav className="breadcrumb" aria-label={t('appDetail.breadcrumbLabel')}>
        <Link to="/">{t('appDetail.breadcrumbRoot')}</Link>
        <span aria-hidden="true">›</span>
        <span aria-current="page">{baseline.name}</span>
      </nav>

      <header className="app-detail-header">
        <div className="app-detail-title">
          <div className="title-row">
            <h2>{baseline.name}</h2>
            <Badge>{toLabel(baseline.connectorType)}</Badge>
            <Badge dot tone={baseline.status === 'ready' ? 'success' : 'warning'}>
              {t(`status.${baseline.status}`)}
            </Badge>
            <span className="version-chip" title={t('appDetail.versionTitle')}>
              v{baseline.currentVersion}
            </span>
          </div>
          <div className="meta">
            <span>
              {t('appDetail.createdBy', {
                user: baseline.createdBy.username,
                date: new Date(baseline.createdAt).toLocaleDateString(i18n.language),
              })}
            </span>
            <span>
              {t('appDetail.lastEdited', {
                when: formatRelative(baseline.updatedAt, i18n.language),
                user: baseline.updatedBy.username,
              })}
            </span>
          </div>
        </div>

        <div className="app-detail-actions">
          {dirty ? (
            <>
              <span className="save-state save-state-dirty" role="status">
                <span aria-hidden="true">● </span>
                {t('appDetail.unsaved', { count: changes.length })}
              </span>
              <Button variant="ghost" onClick={() => setDraft(toDraft(baseline))} disabled={save.isPending}>
                {t('appDetail.discard')}
              </Button>
              <Button variant="primary" onClick={() => void saveNow()} title={t('appDetail.saveShortcut')} disabled={save.isPending}>
                {save.isPending ? t('appDetail.saving') : t('appDetail.save')}
              </Button>
            </>
          ) : (
            <span className="save-state" role="status">
              <span aria-hidden="true">✓ </span>
              {t('appDetail.allSaved')}
            </span>
          )}
          <Menu
            label="⋯"
            ariaLabel={t('appDetail.moreActions')}
            title={t('appDetail.moreActions')}
            triggerClassName="btn btn-secondary btn-icon"
            items={[
              { key: 'delete', label: t('appDetail.delete'), icon: '✕', danger: true, onSelect: () => setConfirmDelete(true) },
            ]}
          />
          <SplitButton
            variant={dirty ? 'secondary' : 'primary'}
            label={t('download.button')}
            onClick={() => setDownloadOpen(true)}
            disabled={dirty}
            title={dirty ? t('appDetail.downloadDisabled') : undefined}
            menuLabel={t('download.moreOptions')}
            menuItems={[
              { key: 'zip', label: t('download.zipWithPreview'), icon: '⬇', onSelect: () => setDownloadOpen(true) },
              { key: 'json', label: t('download.exportManifest'), icon: '{ }', onSelect: () => void handleExportManifest() },
            ]}
          />
        </div>
      </header>

      {conflictVersion !== null && (
        <div className="conflict-banner" role="alert">
          <span className="conflict-banner-icon" aria-hidden="true">!</span>
          <p>{t('appDetail.conflict', { version: conflictVersion })}</p>
          <Button variant="ghost" onClick={() => setConflictVersion(null)}>
            {t('appDetail.keepEditing')}
          </Button>
          <Button onClick={() => void reloadLatest()}>{t('appDetail.reloadLatest')}</Button>
        </div>
      )}

      <Tabs
        idPrefix="connector"
        label={t('appDetail.tabsLabel')}
        activeId={activeTab}
        onChange={selectTab}
        tabs={[
          { id: 'configuration', label: t('appDetail.tabs.configuration') },
          { id: 'scripts', label: t('appDetail.tabs.scripts'), count: draft.scripts.length },
          { id: 'versions', label: t('appDetail.tabs.versions'), count: baseline.currentVersion },
          { id: 'downloads', label: t('appDetail.tabs.downloads'), count: downloads30d.data?.total },
          { id: 'activity', label: t('appDetail.tabs.activity'), count: activity.data?.items.length },
        ]}
      />

      {activeTab === 'configuration' && (
        <TabPanel idPrefix="connector" id="configuration">
          <div className="detail-grid">
            <AppEditor
              draft={draft}
              connectorTypes={CONNECTOR_TYPES}
              onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
            />
            <aside className="detail-sidebar">
              <ReadinessPanel draft={draft} />
              <section className="card" aria-labelledby="downloads-card-title">
                <div className="card-header">
                  <h3 id="downloads-card-title">{t('metrics.cardTitle')}</h3>
                  <button type="button" className="link-btn" onClick={() => selectTab('downloads')}>
                    {t('metrics.viewMetrics')} →
                  </button>
                </div>
                <div className="card-body downloads-card">
                  {downloads30d.data?.lastDownload ? (
                    <>
                      <span className="downloads-card-total">{downloads30d.data.total}</span>
                      <span className="muted">{t('metrics.cardLast30')}</span>
                      <span className="recent-meta">
                        {t('metrics.cardLast', {
                          when: formatRelative(downloads30d.data.lastDownload.at, i18n.language),
                          user: downloads30d.data.lastDownload.user,
                          version: downloads30d.data.lastDownload.version,
                        })}
                      </span>
                    </>
                  ) : (
                    <span className="muted">{t('metrics.cardNever')}</span>
                  )}
                </div>
              </section>
              <section className="card" aria-labelledby="recent-activity-title">
                <div className="card-header">
                  <h3 id="recent-activity-title">{t('appDetail.recentActivity')}</h3>
                  <button type="button" className="link-btn" onClick={() => selectTab('activity')}>
                    {t('appDetail.viewAll')} →
                  </button>
                </div>
                <ul className="card-body recent-activity">
                  {(activity.data?.items ?? []).slice(0, 3).map((entry) => (
                    <li key={`${entry.kind}-${entry.at}-${entry.action}`}>
                      <span className="avatar" aria-hidden="true">{entry.user.slice(0, 1).toUpperCase()}</span>
                      <span>
                        <span className="recent-action">{entry.action}</span>
                        <span className="recent-meta">
                          {entry.user} · {formatRelative(entry.at, i18n.language)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            </aside>
          </div>
        </TabPanel>
      )}

      {activeTab === 'scripts' && (
        <TabPanel idPrefix="connector" id="scripts">
          <ScriptsPanel
            scripts={draft.scripts}
            onChange={(scripts) => setDraft((d) => ({ ...d, scripts }))}
            connectorName={draft.name || baseline.name}
            endpoint={draft.endpoint}
            parameters={draft.parameters}
          />
        </TabPanel>
      )}

      {activeTab === 'downloads' && (
        <TabPanel idPrefix="connector" id="downloads">
          <Suspense fallback={<Skeleton rows={6} label={t('metrics.loading')} />}>
            <DownloadsPanel connectorId={id} onDownload={() => setDownloadOpen(true)} />
          </Suspense>
        </TabPanel>
      )}

      {activeTab === 'versions' && (
        <TabPanel idPrefix="connector" id="versions">
          <VersionsPanel
            connectorId={id}
            currentVersion={baseline.currentVersion}
            restoreDisabledReason={dirty ? t('versions.saveFirst') : undefined}
            onRestore={handleRestore}
          />
        </TabPanel>
      )}

      {activeTab === 'activity' && (
        <TabPanel idPrefix="connector" id="activity">
          {activity.isError ? (
            <ErrorState title={t('appDetail.activityError')} retryLabel={t('common.retry')} onRetry={() => void activity.refetch()} />
          ) : (
            <ActivityLog entries={activity.data?.items ?? []} />
          )}
        </TabPanel>
      )}

      <UnsavedChangesDialog
        open={blocker.state === 'blocked'}
        connectorName={baseline.name}
        onStay={() => blocker.reset?.()}
        onDiscard={() => blocker.proceed?.()}
        onSave={() => {
          void saveNow().then((ok) => (ok ? blocker.proceed?.() : blocker.reset?.()))
        }}
      />

      <DownloadDialog
        open={downloadOpen}
        connectorId={id}
        connectorName={baseline.name}
        onClose={() => {
          setDownloadOpen(false)
          void activity.refetch()
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        tone="danger"
        title={t('dashboard.deleteTitle', { name: baseline.name })}
        message={t('dashboard.deleteMessage')}
        confirmLabel={t('dashboard.deleteConfirmButton')}
        cancelLabel={t('common.cancel')}
        onConfirm={() => void handleDelete()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  )
}
