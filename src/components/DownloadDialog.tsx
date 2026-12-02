import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ErrorState, Modal, Skeleton, useToast } from '../ui'
import { connectorsApi } from '../api/connectors'
import { connectorKeys } from '../api/queries'
import { ApiError } from '../api/client'
import type { PackageWarning } from '../api/types'
import { saveBlob } from '../download'
import { formatRelative } from '../lib/relativeTime'
import { formatBytes } from '../lib/metricsFormat'

interface DownloadDialogProps {
  open: boolean
  connectorId: string
  connectorName: string
  onClose: () => void
}

/**
 * Mock 04: preview exactly what the ZIP contains (not counted), then
 * download it. The server packages the connector's current version and
 * records the download once the transfer completes.
 */
export default function DownloadDialog({ open, connectorId, connectorName, onClose }: DownloadDialogProps) {
  const { t, i18n } = useTranslation()
  const { notify } = useToast()
  const queryClient = useQueryClient()
  const [includeReadme, setIncludeReadme] = useState(true)
  const [downloading, setDownloading] = useState(false)

  const preview = useQuery({
    queryKey: [...connectorKeys.detail(connectorId), 'package', includeReadme],
    queryFn: ({ signal }) => connectorsApi.packagePreview(connectorId, includeReadme, signal),
    enabled: open,
    staleTime: 0,
  })

  function warningText(w: PackageWarning) {
    return t(`download.warnings.${w.code}`, { detail: w.detail })
  }

  async function handleDownload() {
    setDownloading(true)
    try {
      const file = await connectorsApi.downloadZip(connectorId, includeReadme)
      saveBlob(file.filename, file.blob)
      notify(t('download.done', { filename: file.filename }))
      // Counts, sparklines and the activity log now include this download.
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'connectors' && q.queryKey[1] !== 'detail' })
      void queryClient.invalidateQueries({ queryKey: ['metrics'] })
      onClose()
    } catch (err) {
      notify(err instanceof ApiError ? t(`apiErrors.${err.code}`, { defaultValue: err.message }) : t('download.failed'), {
        tone: 'error',
      })
    } finally {
      setDownloading(false)
    }
  }

  const data = preview.data
  const isDraft = data?.status === 'draft'

  return (
    <Modal
      open={open}
      size="md"
      icon="⬇"
      title={t('download.title', { name: connectorName })}
      description={
        data
          ? t('download.subtitle', {
              version: data.version,
              when: formatRelative(data.savedAt, i18n.language),
              user: data.savedBy,
            })
          : undefined
      }
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void handleDownload()} disabled={!data || downloading}>
            {downloading
              ? t('download.downloading')
              : `⬇ ${isDraft ? t('download.downloadAnyway') : t('download.download')}${data ? ` · ${formatBytes(data.zipSize)}` : ''}`}
          </Button>
        </>
      }
    >
      {preview.isError ? (
        <ErrorState title={t('download.previewError')} retryLabel={t('common.retry')} onRetry={() => void preview.refetch()} />
      ) : !data ? (
        <Skeleton rows={5} label={t('download.loading')} />
      ) : (
        <div className="download-body">
          <div className="download-files-header">
            <span className="ui-field-label">{t('download.contents')}</span>
            <span className="muted">
              {t('download.fileCount', { count: data.files.length })} · {formatBytes(data.totalSize)}
            </span>
          </div>
          <ul className="file-tree" aria-label={t('download.contents')}>
            <li className="file-tree-folder">
              <span aria-hidden="true">📁</span> {data.rootFolder}/
            </li>
            {data.files.map((f) => (
              <li key={f.path} className="file-tree-file">
                <span className="file-tree-path">{f.path}</span>
                <span className="file-tree-kind">{t(`download.kinds.${f.kind}`, { defaultValue: '' })}</span>
                <span className="file-tree-size">{formatBytes(f.size)}</span>
              </li>
            ))}
          </ul>

          <div className="callout callout-info">
            <span aria-hidden="true">🔒</span>
            <p>
              <strong>{t('download.secretsTitle')}</strong>{' '}
              {data.secretKeys.length
                ? t('download.secretsList', { keys: data.secretKeys.join(', '), count: data.secretKeys.length })
                : t('download.secretsNone')}
            </p>
          </div>

          {isDraft && (
            <div className="callout callout-warning" role="note">
              <span aria-hidden="true">!</span>
              <div>
                <strong>{t('download.draftTitle')}</strong>
                <ul>
                  {data.warnings.map((w) => (
                    <li key={w.code}>{warningText(w)}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <label className="checkbox-row">
            <input type="checkbox" checked={includeReadme} onChange={(e) => setIncludeReadme(e.target.checked)} />
            {t('download.includeReadme')}
          </label>
          <p className="muted download-note">{t('download.recordedNote')}</p>
        </div>
      )}
    </Modal>
  )
}
