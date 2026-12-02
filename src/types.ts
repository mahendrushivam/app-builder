export type ParameterType = 'string' | 'number' | 'boolean' | 'secret'

export interface Parameter {
  id: string
  key: string
  value: string
  type: ParameterType
  required: boolean
  /**
   * Secrets only: a value is stored server-side. Secrets are write-only, so
   * `value` stays '' unless the user types a replacement.
   */
  hasValue?: boolean
}

export type ConnectorType = 'REST API' | 'RSS / Atom' | 'Webhook' | 'CSV / File' | 'Custom'

export interface ActivityEntry {
  id: string
  user: string
  action: string
  timestamp: string
}

export interface FeedApp {
  id: string
  name: string
  description: string
  connectorType: ConnectorType
  endpoint: string
  parameters: Parameter[]
  activityLog: ActivityEntry[]
  createdAt: string
  updatedAt: string
}
