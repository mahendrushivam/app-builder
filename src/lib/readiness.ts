import type { Parameter } from '../types'

// Client-side mirror of the DB's `connector_overview` Ready/Draft rule
// (server/drizzle/0002_connector_versioning.sql). Keep the two in sync:
// the tests in __tests__/readiness.test.ts use the same cases as the DB tests.

/** Same normalization as SQL connector_env_var_name(): the .env.example name. */
export function envVarName(key: string): string {
  return key
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
}

/** scheme://host… (same pattern as the DB view; format is checked, not reachability). */
export function isValidEndpoint(endpoint: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\/[^\s/]+/i.test(endpoint)
}

export function hasValue(param: Parameter): boolean {
  return param.value.trim() !== '' || (param.type === 'secret' && param.hasValue === true)
}

export interface Readiness {
  status: 'ready' | 'draft'
  hasValidEndpoint: boolean
  /** Required parameters without a value. */
  missingRequired: Parameter[]
  /** Parameters whose key is blank (or only punctuation). */
  blankKeys: Parameter[]
  /** Env-var names used by more than one parameter, e.g. api-key + API_KEY. */
  duplicateEnvNames: string[]
}

export function connectorReadiness(connector: { endpoint: string; parameters: Parameter[] }): Readiness {
  const hasValidEndpoint = isValidEndpoint(connector.endpoint)
  const missingRequired = connector.parameters.filter((p) => p.required && !hasValue(p))
  const blankKeys = connector.parameters.filter((p) => envVarName(p.key) === '')

  const counts = new Map<string, number>()
  for (const p of connector.parameters) {
    const name = envVarName(p.key)
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const duplicateEnvNames = [...counts].filter(([, n]) => n > 1).map(([name]) => name)

  const ready =
    hasValidEndpoint &&
    missingRequired.length === 0 &&
    blankKeys.length === 0 &&
    duplicateEnvNames.length === 0

  return { status: ready ? 'ready' : 'draft', hasValidEndpoint, missingRequired, blankKeys, duplicateEnvNames }
}
