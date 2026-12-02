import { useTranslation } from 'react-i18next'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { makeId } from '../storage'
import { Button } from '../ui'
import { getPresetFields } from '../lib/parameterPresets'
import { connectorReadiness, envVarName } from '../lib/readiness'
import ParameterRow from './ParameterRow.tsx'
import type { ConnectorType, Parameter } from '../types'

interface ParameterEditorProps {
  parameters: Parameter[]
  connectorType: ConnectorType
  /** Controlled: every edit returns the full new list (nothing is saved until the user clicks Save). */
  onChange: (parameters: Parameter[]) => void
}

export default function ParameterEditor({ parameters, connectorType, onChange }: ParameterEditorProps) {
  const { t } = useTranslation()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const presetFields = getPresetFields(connectorType)
  const existingKeys = new Set(parameters.map((p) => p.key.trim().toLowerCase()))
  const newPresetFields = presetFields.filter((f) => !existingKeys.has(f.key.toLowerCase()))

  // Inline validation uses the same rule as the Ready/Draft status.
  const readiness = connectorReadiness({ endpoint: '', parameters })
  const missing = new Set(readiness.missingRequired.map((p) => p.id))
  const duplicates = new Set(readiness.duplicateEnvNames)

  function addParameter() {
    onChange([...parameters, { id: makeId(), key: '', value: '', type: 'string', required: false }])
  }

  function applyPreset() {
    if (newPresetFields.length === 0) return
    onChange([
      ...parameters,
      ...newPresetFields.map((f) => ({ id: makeId(), key: f.key, value: '', type: f.type, required: f.required })),
    ])
  }

  function updateParameter(id: string, patch: Partial<Parameter>) {
    onChange(parameters.map((p) => (p.id === id ? { ...p, ...patch } : p)))
  }

  function removeParameter(id: string) {
    onChange(parameters.filter((p) => p.id !== id))
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const fromIndex = parameters.findIndex((p) => p.id === active.id)
    const toIndex = parameters.findIndex((p) => p.id === over.id)
    if (fromIndex === -1 || toIndex === -1) return
    onChange(arrayMove(parameters, fromIndex, toIndex))
  }

  return (
    <section className="card param-editor" aria-labelledby="param-editor-title">
      <div className="card-header">
        <h3 id="param-editor-title">
          {t('parameterEditor.title')} <span className="count-pill">{parameters.length}</span>
        </h3>
        <div className="param-editor-actions">
          {presetFields.length > 0 && (
            <Button
              size="sm"
              onClick={applyPreset}
              disabled={newPresetFields.length === 0}
              title={newPresetFields.length === 0 ? t('parameterEditor.presetAlreadyApplied') : undefined}
            >
              {t('parameterEditor.applyPreset', { connectorType })}
            </Button>
          )}
          <Button size="sm" onClick={addParameter}>
            {t('parameterEditor.addParameter')}
          </Button>
        </div>
      </div>

      {parameters.length === 0 ? (
        <p className="muted card-body">{t('parameterEditor.noParameters')}</p>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <div className="ui-table-scroll">
            <table className="ui-table param-table">
              <thead>
                <tr>
                  <th className="drag-handle-cell"></th>
                  <th>{t('parameterEditor.columns.key')}</th>
                  <th>{t('parameterEditor.columns.value')}</th>
                  <th>{t('parameterEditor.columns.type')}</th>
                  <th className="center">{t('parameterEditor.columns.required')}</th>
                  <th></th>
                </tr>
              </thead>
              <SortableContext items={parameters.map((p) => p.id)} strategy={verticalListSortingStrategy}>
                <tbody>
                  {parameters.map((param) => {
                    const name = envVarName(param.key)
                    return (
                      <ParameterRow
                        key={param.id}
                        param={param}
                        onUpdate={updateParameter}
                        onRemove={removeParameter}
                        keyError={
                          name && duplicates.has(name) ? t('parameterEditor.duplicateKey', { name }) : undefined
                        }
                        valueError={missing.has(param.id) ? t('parameterEditor.requiredMissing') : undefined}
                      />
                    )
                  })}
                </tbody>
              </SortableContext>
            </table>
          </div>
        </DndContext>
      )}
    </section>
  )
}
