import { useTranslation } from 'react-i18next'
import { Badge, Table } from '../ui'
import type { TableColumn } from '../ui'
import type { TimelineEntry } from '../api/types'

interface ActivityLogProps {
  entries: TimelineEntry[]
}

/** Merged timeline: saved versions + other events (deletes, secret rotations). Newest first. */
export default function ActivityLog({ entries }: ActivityLogProps) {
  const { t, i18n } = useTranslation()
  const columns: TableColumn<TimelineEntry>[] = [
    { key: 'user', header: t('activityLog.columns.user'), width: '22%', render: (e) => e.user },
    {
      // `action` is a stored English audit record; it isn't re-translated
      // when the UI language changes (see README › Internationalization).
      key: 'action',
      header: t('activityLog.columns.action'),
      render: (e) => (
        <span className="activity-action">
          {e.kind === 'version' && e.version !== null && <span className="version-chip">v{e.version}</span>}
          {e.action}
          {e.archived && <Badge>{t('versions.archived')}</Badge>}
        </span>
      ),
    },
    {
      key: 'timestamp',
      header: t('activityLog.columns.when'),
      width: '25%',
      render: (e) => new Date(e.at).toLocaleString(i18n.language),
    },
  ]

  return (
    <div className="activity-log">
      <h3>{t('activityLog.title')}</h3>
      <Table
        columns={columns}
        rows={entries}
        rowKey={(e) => `${e.kind}-${e.version ?? ''}-${e.at}-${e.action}`}
        emptyMessage={t('activityLog.empty')}
        mobileCards
      />
    </div>
  )
}
