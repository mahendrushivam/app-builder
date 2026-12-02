import type { ConnectorType } from '../types'
import type { ConnectorTypeSlug } from './types'

// The API stores stable slugs; the UI shows product names (not translated).
export const TYPE_LABELS: Record<ConnectorTypeSlug, ConnectorType> = {
  rest_api: 'REST API',
  rss_atom: 'RSS / Atom',
  webhook: 'Webhook',
  csv_file: 'CSV / File',
  custom: 'Custom',
}

export const TYPE_SLUGS = Object.keys(TYPE_LABELS) as ConnectorTypeSlug[]

export const toLabel = (slug: ConnectorTypeSlug): ConnectorType => TYPE_LABELS[slug]

export function toSlug(label: ConnectorType): ConnectorTypeSlug {
  const entry = Object.entries(TYPE_LABELS).find(([, l]) => l === label)
  return (entry?.[0] ?? 'custom') as ConnectorTypeSlug
}
