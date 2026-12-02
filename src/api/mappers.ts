import type { ConnectorDraft } from '../lib/connectorChanges'
import type { FeedApp } from '../types'
import { toLabel, toSlug } from './connectorTypes'
import type { ConnectorDetail, DatasetConnector, LegacyConnectorInput, SaveConnectorInput } from './types'

/** Server connector → editable draft (secret values are never known: '' + hasValue). */
export function toDraft(c: ConnectorDetail): ConnectorDraft {
  return {
    name: c.name,
    description: c.description,
    connectorType: toLabel(c.connectorType),
    endpoint: c.endpoint,
    parameters: c.parameters.map((p) => ({
      id: p.id,
      key: p.key,
      type: p.type,
      required: p.required,
      value: p.value ?? '',
      ...(p.type === 'secret' ? { hasValue: p.hasValue } : {}),
    })),
    scripts: c.scripts.map(({ id, filename, language, content }) => ({ id, filename, language, content })),
  }
}

/**
 * Draft → save body. Secrets: a typed value replaces the stored one; an
 * untouched secret is omitted (server keeps it); no value at all → null.
 */
export function toConfigInput(draft: ConnectorDraft): Omit<SaveConnectorInput, 'expectedVersion'> {
  return {
    name: draft.name.trim(),
    description: draft.description,
    connectorType: toSlug(draft.connectorType),
    endpoint: draft.endpoint.trim(),
    parameters: draft.parameters.map((p) => {
      const base = { id: p.id, key: p.key.trim(), type: p.type, required: p.required }
      if (p.type !== 'secret') return { ...base, value: p.value }
      if (p.value !== '') return { ...base, value: p.value }
      return p.hasValue ? base : { ...base, value: null }
    }),
    scripts: draft.scripts.map((s) => ({ id: s.id, filename: s.filename.trim(), language: s.language, content: s.content })),
  }
}

/** API dataset → the FeedApp shape the analytics charts and exports use. */
export function toFeedApp(c: DatasetConnector | (ConnectorDetail & { activity?: DatasetConnector['activity'] })): FeedApp {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    connectorType: toLabel(c.connectorType),
    endpoint: c.endpoint,
    parameters: c.parameters.map((p) => ({
      id: p.id,
      key: p.key,
      type: p.type,
      required: p.required,
      value: p.value ?? '',
    })),
    activityLog: (c.activity ?? []).map((a, i) => ({ id: `${c.id}-${i}`, user: a.user, action: a.action, timestamp: a.at })),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  }
}

/** Legacy / exported FeedApp → import payload (its id becomes the import key). */
export function toLegacyInput(app: Partial<FeedApp> & { id: string }): LegacyConnectorInput {
  return {
    id: app.id,
    name: app.name,
    description: app.description,
    connectorType: app.connectorType,
    endpoint: app.endpoint,
    parameters: (app.parameters ?? []).map((p) => ({
      id: p.id,
      key: p.key ?? '',
      value: p.value ?? '',
      type: p.type ?? 'string',
      required: p.required ?? false,
    })),
  }
}
