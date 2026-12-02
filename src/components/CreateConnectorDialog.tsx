import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Input, Modal } from '../ui'
import { TYPE_LABELS, TYPE_SLUGS } from '../api/connectorTypes'
import { useCreateConnector } from '../api/queries'
import { ApiError } from '../api/client'
import { getPresetFields } from '../lib/parameterPresets'
import type { ConnectorDetail, ConnectorTypeSlug } from '../api/types'

interface CreateConnectorDialogProps {
  open: boolean
  onClose: () => void
  onCreated: (connector: ConnectorDetail) => void
}

const TYPE_ICONS: Record<ConnectorTypeSlug, string> = {
  rest_api: '</>',
  rss_atom: '◉',
  webhook: '⚡',
  csv_file: '▤',
  custom: '✦',
}

/** Mock 02: name first, type cards, optional endpoint, preset opt-in. One POST. */
export default function CreateConnectorDialog({ open, onClose, onCreated }: CreateConnectorDialogProps) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [type, setType] = useState<ConnectorTypeSlug>('rest_api')
  const [endpoint, setEndpoint] = useState('')
  const [applyPreset, setApplyPreset] = useState(true)
  const [nameError, setNameError] = useState<string>()
  const nameRef = useRef<HTMLInputElement>(null)
  const create = useCreateConnector()

  const preset = getPresetFields(TYPE_LABELS[type])

  function reset() {
    setName('')
    setType('rest_api')
    setEndpoint('')
    setApplyPreset(true)
    setNameError(undefined)
    create.reset()
  }

  function close() {
    reset()
    onClose()
  }

  async function submit(e?: FormEvent) {
    e?.preventDefault()
    if (!name.trim()) {
      setNameError(t('createConnector.nameRequired'))
      nameRef.current?.focus()
      return
    }
    try {
      const connector = await create.mutateAsync({
        name: name.trim(),
        connectorType: type,
        endpoint: endpoint.trim(),
        description: '',
        parameters: [],
        scripts: [],
        applyPreset: applyPreset && preset.length > 0,
      })
      reset()
      onCreated(connector)
    } catch {
      // shown below from create.error
    }
  }

  const serverError =
    create.error instanceof ApiError
      ? t(`apiErrors.${create.error.code}`, { defaultValue: create.error.message })
      : create.error
        ? t('apiErrors.network_error')
        : undefined

  return (
    <Modal
      open={open}
      size="md"
      title={t('createConnector.title')}
      description={t('createConnector.subtitle')}
      onClose={close}
      initialFocusRef={nameRef}
      footer={
        <>
          <span className="modal-hint">{t('createConnector.shortcut')}</span>
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={create.isPending}>
            {create.isPending ? t('createConnector.creating') : t('createConnector.create')}
          </Button>
        </>
      }
    >
      <form
        className="create-form"
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void submit()
        }}
      >
        <Input
          ref={nameRef}
          id="create-name"
          label={t('createConnector.nameLabel')}
          value={name}
          maxLength={120}
          error={nameError}
          placeholder={t('createConnector.namePlaceholder')}
          onChange={(e) => {
            setName(e.target.value)
            setNameError(undefined)
          }}
        />

        <fieldset className="type-cards">
          <legend className="ui-field-label">{t('createConnector.typeLabel')}</legend>
          {TYPE_SLUGS.map((slug) => (
            <label key={slug} className={`type-card ${slug === type ? 'type-card-selected' : ''}`}>
              <input
                type="radio"
                name="connector-type"
                value={slug}
                checked={slug === type}
                onChange={() => setType(slug)}
              />
              <span className="type-card-icon" aria-hidden="true">{TYPE_ICONS[slug]}</span>
              <span className="type-card-title">{TYPE_LABELS[slug]}</span>
              <span className="type-card-description">{t(`createConnector.typeDescriptions.${slug}`)}</span>
            </label>
          ))}
        </fieldset>

        <Input
          id="create-endpoint"
          label={t('createConnector.endpointLabel')}
          value={endpoint}
          inputMode="url"
          placeholder={t(`createConnector.endpointPlaceholders.${type}`)}
          hint={t('createConnector.endpointHint')}
          onChange={(e) => setEndpoint(e.target.value)}
        />

        {preset.length > 0 && (
          <label className="preset-option">
            <input type="checkbox" checked={applyPreset} onChange={(e) => setApplyPreset(e.target.checked)} />
            <span>
              <span className="preset-option-title">
                {t('createConnector.presetLabel', { type: TYPE_LABELS[type] })}
              </span>
              <span className="preset-option-keys">
                {preset.map((f) => (
                  <code key={f.key}>
                    {f.type === 'secret' ? '🔒 ' : ''}
                    {f.key}
                  </code>
                ))}
              </span>
            </span>
          </label>
        )}

        {serverError && (
          <p className="form-error" role="alert">
            {serverError}
          </p>
        )}
        {/* Enter in a field submits */}
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
