import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '../ui'

interface UnsavedChangesDialogProps {
  open: boolean
  connectorName: string
  onStay: () => void
  onDiscard: () => void
  onSave: () => void
}

/** Shown when the user tries to leave a connector with unsaved edits. */
export default function UnsavedChangesDialog({
  open,
  connectorName,
  onStay,
  onDiscard,
  onSave,
}: UnsavedChangesDialogProps) {
  const { t } = useTranslation()
  const stayRef = useRef<HTMLButtonElement>(null)
  return (
    <Modal
      open={open}
      tone="warning"
      icon="!"
      title={t('unsaved.title')}
      description={t('unsaved.message', { name: connectorName })}
      onClose={onStay}
      initialFocusRef={stayRef}
      footer={
        <>
          <Button ref={stayRef} variant="ghost" onClick={onStay}>
            {t('unsaved.stay')}
          </Button>
          <Button variant="danger" onClick={onDiscard}>
            {t('unsaved.discard')}
          </Button>
          <Button variant="primary" onClick={onSave}>
            {t('unsaved.save')}
          </Button>
        </>
      }
    />
  )
}
