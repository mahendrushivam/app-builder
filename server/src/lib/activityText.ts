import type { VersionChangeKind } from '../db/schema.js'

const FIELD_LABELS: Record<string, string> = {
  name: 'name',
  description: 'description',
  connectorType: 'connector type',
  endpoint: 'endpoint',
  parameters: 'parameters',
  scripts: 'scripts',
}

/**
 * English audit text for a version, e.g. "Updated name, endpoint and
 * parameters". Same wording as the frontend's describeChanges(); activity
 * text stays English regardless of UI language (audit-log convention).
 */
export function describeVersion(v: {
  changeKind: VersionChangeKind
  changedFields: string[]
  restoredFromVersion: number | null
}): string {
  switch (v.changeKind) {
    case 'create':
      return 'Created connector'
    case 'import':
      return 'Imported connector'
    case 'restore':
      return `Restored version ${v.restoredFromVersion}`
    default: {
      const labels = v.changedFields.map((f) => FIELD_LABELS[f] ?? f)
      if (labels.length === 0) return 'Saved'
      const list =
        labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
      return `Updated ${list}`
    }
  }
}
