import { CONNECTOR_TYPE_LABELS, connectorType } from '../db/schema.js'
import type { ConnectorTypeSlug, ParameterType } from '../db/schema.js'

export const CONNECTOR_TYPE_SLUGS = connectorType.enumValues

const SLUG_BY_LABEL = new Map(
  Object.entries(CONNECTOR_TYPE_LABELS).map(([slug, label]) => [label.toLowerCase(), slug as ConnectorTypeSlug]),
)

/** Accepts a slug ("rss_atom") or a legacy display label ("RSS / Atom"). */
export function toConnectorTypeSlug(value: string): ConnectorTypeSlug | undefined {
  const v = value.trim()
  if ((CONNECTOR_TYPE_SLUGS as readonly string[]).includes(v)) return v as ConnectorTypeSlug
  return SLUG_BY_LABEL.get(v.toLowerCase())
}

export interface PresetField {
  key: string
  type: ParameterType
  required: boolean
}

// Same presets as the frontend (src/lib/parameterPresets.ts).
export const PARAMETER_PRESETS: Record<ConnectorTypeSlug, PresetField[]> = {
  rest_api: [
    { key: 'base_url', type: 'string', required: true },
    { key: 'api_key', type: 'secret', required: true },
    { key: 'timeout_ms', type: 'number', required: false },
  ],
  rss_atom: [
    { key: 'feed_url', type: 'string', required: true },
    { key: 'poll_interval_minutes', type: 'number', required: false },
  ],
  webhook: [
    { key: 'callback_url', type: 'string', required: true },
    { key: 'signing_secret', type: 'secret', required: true },
  ],
  csv_file: [
    { key: 'file_path', type: 'string', required: true },
    { key: 'delimiter', type: 'string', required: false },
    { key: 'has_header_row', type: 'boolean', required: false },
  ],
  custom: [],
}
