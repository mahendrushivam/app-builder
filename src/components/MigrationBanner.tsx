import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, useToast } from '../ui'
import { useImportLegacy } from '../api/queries'
import { toLegacyInput } from '../api/mappers'
import { dismissMigrationFor, isMigrationDismissed, loadLegacyApps, markLegacyAppsMigrated } from '../storage'

/**
 * Mock 07: one-time import of connectors that were stored only in this
 * browser (pre-Milestone 3). Idempotent server-side (legacy ids become
 * import keys), and the local copy is renamed rather than deleted.
 */
export default function MigrationBanner() {
  const { t } = useTranslation()
  const { notify } = useToast()
  const importLegacy = useImportLegacy()
  const [legacy, setLegacy] = useState(() => (isMigrationDismissed() ? [] : loadLegacyApps()))

  if (legacy.length === 0) return null

  async function handleImport() {
    try {
      const result = await importLegacy.mutateAsync(legacy.map(toLegacyInput))
      markLegacyAppsMigrated()
      setLegacy([])
      notify(
        t('migration.done', { count: result.imported.length }) +
          (result.skipped.length ? ` ${t('migration.skipped', { count: result.skipped.length })}` : ''),
      )
    } catch {
      notify(t('migration.failed'), { tone: 'error' })
    }
  }

  return (
    <section className="migration-banner" aria-labelledby="migration-title">
      <span className="migration-banner-icon" aria-hidden="true">☁</span>
      <div className="migration-banner-text">
        <h2 id="migration-title">{t('migration.title', { count: legacy.length })}</h2>
        <p>{t('migration.description')}</p>
      </div>
      <div className="migration-banner-actions">
        <Button
          variant="ghost"
          onClick={() => {
            dismissMigrationFor(7)
            setLegacy([])
          }}
        >
          {t('migration.notNow')}
        </Button>
        <Button variant="primary" onClick={() => void handleImport()} disabled={importLegacy.isPending}>
          {importLegacy.isPending ? t('migration.importing') : t('migration.import', { count: legacy.length })}
        </Button>
      </div>
    </section>
  )
}
