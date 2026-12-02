import type { ConnectorType, Parameter } from '../types'
import type { ScriptLanguage } from '../api/types'

export interface DraftScript {
  id: string
  filename: string
  language: ScriptLanguage
  content: string
}

/** The fields a user edits and saves as one unit (one save = one version). */
export interface ConnectorDraft {
  name: string
  description: string
  connectorType: ConnectorType
  endpoint: string
  parameters: Parameter[]
  scripts: DraftScript[]
}

export type ChangedField = 'name' | 'description' | 'connectorType' | 'endpoint' | 'parameters' | 'scripts'

const FIELDS: ChangedField[] = ['name', 'description', 'connectorType', 'endpoint', 'parameters', 'scripts']

/** Same field names and order as connector_versions.changed_fields in the DB. */
export function changedFields(saved: ConnectorDraft, draft: ConnectorDraft): ChangedField[] {
  return FIELDS.filter((field) =>
    field === 'parameters' || field === 'scripts'
      ? JSON.stringify(saved[field]) !== JSON.stringify(draft[field])
      : saved[field] !== draft[field],
  )
}

const LABELS: Record<ChangedField, string> = {
  name: 'name',
  description: 'description',
  connectorType: 'connector type',
  endpoint: 'endpoint',
  parameters: 'parameters',
  scripts: 'scripts',
}

/**
 * English audit text, e.g. "Updated name, endpoint and parameters" (same
 * wording as the server's activity text; stays English in every UI language).
 */
export function describeChanges(fields: ChangedField[]): string {
  const labels = fields.map((f) => LABELS[f])
  if (labels.length === 0) return 'Saved without changes'
  const list =
    labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
  return `Updated ${list}`
}
