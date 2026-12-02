import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge, Button, ConfirmDialog, ErrorState, Skeleton, Table } from '../ui'
import type { TableColumn } from '../ui'
import { useVersions } from '../api/queries'
import type { VersionSummary } from '../api/types'
import { formatRelative } from '../lib/relativeTime'

interface VersionsPanelProps {
  connectorId: string
  currentVersion: number
  /** Restoring replaces the config, so it's blocked while the draft has unsaved edits. */
  restoreDisabledReason?: string
  onRestore: (version: number) => Promise<void>
}

/**
 * Version history (DB-level versioning). Versions older than the retention
 * window are archived: their content is gone but the entry and its download
 * count remain, so they're listed but can't be restored.
 */
export default function VersionsPanel({ connectorId, currentVersion, restoreDisabledReason, onRestore }: VersionsPanelProps) {
  const { t, i18n } = useTranslation()
  const versions = useVersions(connectorId)
  const [pending, setPending] = useState<number | null>(null)

  if (versions.isPending) return <Skeleton rows={3} label={t('versions.loading')} />
  if (versions.isError) {
    return (
      <ErrorState
        title={t('versions.loadError')}
        retryLabel={t('common.retry')}
        onRetry={() => void versions.refetch()}
      />
    )
  }

  const columns: TableColumn<VersionSummary>[] = [
    {
      key: 'version',
      header: t('versions.columns.version'),
      width: '150px',
      render: (v) => (
        <span className="version-cell">
          <span className="version-chip">v{v.version}</span>
          {v.version === currentVersion && <Badge tone="accent">{t('versions.current')}</Badge>}
        </span>
      ),
    },
    {
      key: 'change',
      header: t('versions.columns.change'),
      render: (v) => (
        <div className="name-cell">
          <span>{v.summary}</span>
          {v.changeNote && <span className="name-cell-description">“{v.changeNote}”</span>}
        </div>
      ),
    },
    { key: 'author', header: t('versions.columns.author'), render: (v) => v.createdBy.username },
    {
      key: 'when',
      header: t('versions.columns.when'),
      render: (v) => (
        <span title={new Date(v.createdAt).toLocaleString(i18n.language)}>{formatRelative(v.createdAt, i18n.language)}</span>
      ),
    },
    {
      key: 'downloads',
      header: t('versions.columns.downloads'),
      align: 'center',
      render: (v) => v.downloadCount,
    },
    {
      key: 'state',
      header: t('versions.columns.state'),
      render: (v) =>
        v.archived ? (
          <Badge title={t('versions.archivedHint')}>{t('versions.archived')}</Badge>
        ) : (
          <Badge tone="success">{t('versions.active')}</Badge>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (v) =>
        v.version === currentVersion || v.archived ? null : (
          <Button
            size="sm"
            disabled={Boolean(restoreDisabledReason)}
            title={restoreDisabledReason}
            aria-label={t('versions.restoreLabel', { version: v.version })}
            onClick={() => setPending(v.version)}
          >
            ↺ {t('versions.restore')}
          </Button>
        ),
    },
  ]

  return (
    <section aria-labelledby="versions-title">
      <div className="section-header">
        <h3 id="versions-title">{t('versions.title')}</h3>
        <p className="muted">{t('versions.retentionNote')}</p>
      </div>
      <Table columns={columns} rows={versions.data.items} rowKey={(v) => String(v.version)} mobileCards />
      <ConfirmDialog
        open={pending !== null}
        title={t('versions.confirmTitle', { version: pending })}
        message={t('versions.confirmMessage', { version: pending, next: currentVersion + 1 })}
        confirmLabel={t('versions.restore')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const version = pending!
          setPending(null)
          void onRestore(version)
        }}
      />
    </section>
  )
}
