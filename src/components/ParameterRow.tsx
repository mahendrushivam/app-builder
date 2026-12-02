import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useTranslation } from 'react-i18next'
import { Input, Select } from '../ui'
import type { Parameter, ParameterType } from '../types'

const PARAM_TYPES: ParameterType[] = ['string', 'number', 'boolean', 'secret']

interface ParameterRowProps {
  param: Parameter
  onUpdate: (id: string, patch: Partial<Parameter>) => void
  onRemove: (id: string) => void
  keyError?: string
  valueError?: string
}

export default function ParameterRow({ param, onUpdate, onRemove, keyError, valueError }: ParameterRowProps) {
  const { t } = useTranslation()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: param.id,
  })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }
  const keyName = param.key || t('parameterEditor.unnamed')

  return (
    <tr ref={setNodeRef} style={style}>
      <td className="drag-handle-cell">
        <button
          type="button"
          className="drag-handle"
          title={t('parameterEditor.dragTooltip')}
          aria-label={t('parameterEditor.dragLabel', { key: keyName })}
          {...attributes}
          {...listeners}
        >
          ⠿
        </button>
      </td>
      <td>
        <Input
          type="text"
          aria-label={t('parameterEditor.columns.key')}
          placeholder={t('parameterEditor.keyPlaceholder')}
          value={param.key}
          error={keyError}
          onChange={(e) => onUpdate(param.id, { key: e.target.value })}
        />
      </td>
      <td>
        <Input
          type={param.type === 'secret' ? 'password' : 'text'}
          aria-label={t('parameterEditor.valueLabel', { key: keyName })}
          placeholder={
            param.type === 'secret' && param.hasValue
              ? t('parameterEditor.secretSetPlaceholder')
              : t('parameterEditor.valuePlaceholder')
          }
          value={param.value}
          error={valueError}
          autoComplete="off"
          onChange={(e) => onUpdate(param.id, { value: e.target.value })}
        />
      </td>
      <td>
        <Select
          aria-label={t('parameterEditor.typeLabel', { key: keyName })}
          value={param.type}
          onChange={(e) => onUpdate(param.id, { type: e.target.value as ParameterType })}
        >
          {PARAM_TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </Select>
      </td>
      <td className="center param-required-cell" data-label={t('parameterEditor.columns.required')}>
        <input
          type="checkbox"
          aria-label={t('parameterEditor.requiredLabel', { key: keyName })}
          checked={param.required}
          onChange={(e) => onUpdate(param.id, { required: e.target.checked })}
        />
      </td>
      <td>
        <button
          type="button"
          className="icon-btn"
          title={t('parameterEditor.removeTooltip')}
          aria-label={t('parameterEditor.removeLabel', { key: keyName })}
          onClick={() => onRemove(param.id)}
        >
          ×
        </button>
      </td>
    </tr>
  )
}
