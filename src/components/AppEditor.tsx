import { useTranslation } from 'react-i18next'
import ParameterEditor from './ParameterEditor.tsx'
import { Input, Select, TextArea } from '../ui'
import { isValidEndpoint } from '../lib/readiness'
import type { ConnectorDraft } from '../lib/connectorChanges'
import type { ConnectorType } from '../types'

interface AppEditorProps {
  draft: ConnectorDraft
  connectorTypes: ConnectorType[]
  /** Controlled: edits only change the draft; the page decides when to save. */
  onChange: (patch: Partial<ConnectorDraft>) => void
}

export default function AppEditor({ draft, connectorTypes, onChange }: AppEditorProps) {
  const { t } = useTranslation()
  const endpointError =
    draft.endpoint.trim() && !isValidEndpoint(draft.endpoint) ? t('appEditor.endpointInvalid') : undefined

  return (
    <div className="app-editor">
      <section className="card" aria-labelledby="general-title">
        <div className="card-header">
          <h3 id="general-title">{t('appEditor.general')}</h3>
        </div>
        <div className="card-body form-grid">
          <Input
            id="connector-name"
            label={t('appEditor.nameLabel')}
            type="text"
            value={draft.name}
            placeholder={t('appEditor.namePlaceholder')}
            maxLength={120}
            onChange={(e) => onChange({ name: e.target.value })}
          />
          <TextArea
            id="connector-description"
            label={t('appEditor.descriptionLabel')}
            value={draft.description}
            placeholder={t('appEditor.descriptionPlaceholder')}
            onChange={(e) => onChange({ description: e.target.value })}
          />
          <div className="form-row">
            <Select
              id="connector-type"
              label={t('appEditor.connectorTypeLabel')}
              value={draft.connectorType}
              onChange={(e) => onChange({ connectorType: e.target.value as ConnectorType })}
            >
              {connectorTypes.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
            <Input
              id="connector-endpoint"
              label={t('appEditor.endpointLabel')}
              type="text"
              inputMode="url"
              placeholder={t('appEditor.endpointPlaceholder')}
              value={draft.endpoint}
              error={endpointError}
              hint={draft.endpoint.trim() ? undefined : t('appEditor.endpointHint')}
              onChange={(e) => onChange({ endpoint: e.target.value })}
            />
          </div>
        </div>
      </section>

      <ParameterEditor
        parameters={draft.parameters}
        connectorType={draft.connectorType}
        onChange={(parameters) => onChange({ parameters })}
      />
    </div>
  )
}
