import { useTranslation } from 'react-i18next'
import { Badge } from '../ui'
import { connectorReadiness } from '../lib/readiness'
import type { ConnectorDraft } from '../lib/connectorChanges'

interface Check {
  key: string
  ok: boolean
  label: string
  detail?: string
}

/** Live checklist of what keeps the (unsaved) draft from being Ready. */
export default function ReadinessPanel({ draft }: { draft: ConnectorDraft }) {
  const { t } = useTranslation()
  const r = connectorReadiness(draft)
  const keysOk = r.blankKeys.length === 0 && r.duplicateEnvNames.length === 0

  const checks: Check[] = [
    { key: 'name', ok: draft.name.trim() !== '', label: t('readiness.name') },
    { key: 'endpoint', ok: r.hasValidEndpoint, label: t('readiness.endpoint') },
    {
      key: 'required',
      ok: r.missingRequired.length === 0,
      label: r.missingRequired.length === 0
        ? t('readiness.required')
        : t('readiness.requiredMissing', { count: r.missingRequired.length }),
      detail: r.missingRequired.map((p) => p.key || t('parameterEditor.unnamed')).join(', ') || undefined,
    },
    {
      key: 'keys',
      ok: keysOk,
      label: keysOk ? t('readiness.keys') : t('readiness.keysProblem'),
      detail: [
        r.blankKeys.length ? t('readiness.blankKeys', { count: r.blankKeys.length }) : '',
        ...r.duplicateEnvNames,
      ].filter(Boolean).join(', ') || undefined,
    },
  ]
  const passed = checks.filter((c) => c.ok).length

  return (
    <section className="card" aria-labelledby="readiness-title">
      <div className="card-header">
        <h3 id="readiness-title">{t('readiness.title')}</h3>
        <Badge tone={passed === checks.length ? 'success' : 'warning'}>
          {t('readiness.progress', { passed, total: checks.length })}
        </Badge>
      </div>
      <ul className="card-body checklist">
        {checks.map((c) => (
          <li key={c.key} className={c.ok ? 'check-ok' : 'check-bad'}>
            <span className="check-icon" aria-hidden="true">{c.ok ? '✓' : '!'}</span>
            <span>
              <span className="visually-hidden">{c.ok ? t('readiness.passed') : t('readiness.failed')}: </span>
              {c.label}
              {c.detail && <span className="check-detail">{c.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
