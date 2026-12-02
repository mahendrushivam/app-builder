import type { ConnectorType, ParameterType } from '../types'

export interface PresetField {
  key: string
  type: ParameterType
  required: boolean
}

const PRESETS: Record<ConnectorType, PresetField[]> = {
  'REST API': [
    { key: 'base_url', type: 'string', required: true },
    { key: 'api_key', type: 'secret', required: true },
    { key: 'timeout_ms', type: 'number', required: false },
  ],
  'RSS / Atom': [
    { key: 'feed_url', type: 'string', required: true },
    { key: 'poll_interval_minutes', type: 'number', required: false },
  ],
  Webhook: [
    { key: 'callback_url', type: 'string', required: true },
    { key: 'signing_secret', type: 'secret', required: true },
  ],
  'CSV / File': [
    { key: 'file_path', type: 'string', required: true },
    { key: 'delimiter', type: 'string', required: false },
    { key: 'has_header_row', type: 'boolean', required: false },
  ],
  Custom: [],
}

export function getPresetFields(connectorType: ConnectorType): PresetField[] {
  return PRESETS[connectorType] ?? []
}
