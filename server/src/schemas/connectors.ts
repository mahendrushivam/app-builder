import { z } from 'zod'
import {
  MAX_SCRIPT_BYTES,
  MAX_SCRIPTS_PER_CONNECTOR,
  connectorType,
  parameterType,
  scriptLanguage,
} from '../db/schema.js'

export const connectorTypeSlug = z.enum(connectorType.enumValues)

/**
 * One parameter in a save/create body.
 *  - non-secret: `value` is the value ('' if omitted).
 *  - secret: `value` omitted → keep the stored secret (matched by `id`);
 *            string → set/replace; null or '' → clear.
 * `id` is honoured only if it already belongs to this connector; otherwise
 * the server assigns one.
 */
export const parameterInput = z.object({
  id: z.string().uuid().optional(),
  key: z.string().trim().max(128),
  type: z.enum(parameterType.enumValues),
  required: z.boolean().default(false),
  value: z.string().max(10_000).nullable().optional(),
})
export type ParameterInput = z.infer<typeof parameterInput>

/** Same rule as the DB CHECK: flat, safe name ending in .py / .js / .mjs. */
export const SCRIPT_FILENAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.(py|js|mjs)$/

export const scriptInput = z
  .object({
    id: z.string().uuid().optional(),
    filename: z
      .string()
      .trim()
      .max(100)
      .regex(SCRIPT_FILENAME, 'Use a simple file name ending in .py, .js or .mjs (letters, digits, _ . -)'),
    language: z.enum(scriptLanguage.enumValues),
    content: z
      .string()
      .refine((c) => Buffer.byteLength(c, 'utf8') <= MAX_SCRIPT_BYTES, `Scripts are limited to ${MAX_SCRIPT_BYTES / 1024} KB`),
  })
  .refine((s) => (s.language === 'python') === s.filename.endsWith('.py'), {
    message: 'The file extension must match the language (.py for Python, .js/.mjs for JavaScript)',
    path: ['filename'],
  })
export type ScriptInput = z.infer<typeof scriptInput>

const scriptList = z
  .array(scriptInput)
  .max(MAX_SCRIPTS_PER_CONNECTOR, `At most ${MAX_SCRIPTS_PER_CONNECTOR} scripts per connector`)
  .default([])
  .superRefine((scripts, ctx) => {
    const seen = new Set<string>()
    scripts.forEach((s, i) => {
      const name = s.filename.toLowerCase()
      if (seen.has(name)) ctx.addIssue({ code: 'custom', message: `Duplicate script name "${s.filename}"`, path: [i, 'filename'] })
      seen.add(name)
    })
  })

const configFields = {
  name: z.string().trim().min(1, 'Name is required').max(120),
  description: z.string().max(2_000).default(''),
  connectorType: connectorTypeSlug,
  // Format isn't enforced on save (a Draft may have a half-typed URL); the
  // Ready/Draft rule reports it instead.
  endpoint: z.string().trim().max(2_048).default(''),
  parameters: z.array(parameterInput).max(200).default([]),
  scripts: scriptList,
}

export const createConnectorBody = z.object({
  ...configFields,
  /** Add the connector type's recommended parameters that aren't already present. */
  applyPreset: z.boolean().default(false),
})
export type CreateConnectorBody = z.infer<typeof createConnectorBody>

/** Manual save: the whole config at once ⇒ one transaction ⇒ at most one version. */
export const saveConnectorBody = z.object({
  ...configFields,
  expectedVersion: z.number().int().min(0),
  changeNote: z.string().trim().max(500).optional(),
})
export type SaveConnectorBody = z.infer<typeof saveConnectorBody>

export const restoreVersionBody = z.object({
  expectedVersion: z.number().int().min(0),
  changeNote: z.string().trim().max(500).optional(),
})

export const listConnectorsQuery = z.object({
  search: z.string().trim().max(200).optional(),
  type: connectorTypeSlug.optional(),
  status: z.enum(['ready', 'draft']).optional(),
  sort: z
    .enum(['updated_desc', 'updated_asc', 'name_asc', 'name_desc', 'created_desc', 'downloads_desc'])
    .default('updated_desc'),
  /** IANA time zone for the 30-day download window (default UTC). */
  tz: z.string().max(64).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})
export type ListConnectorsQuery = z.infer<typeof listConnectorsQuery>

export const activityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Cursor: ISO timestamp; returns entries strictly older than it. */
  before: z.string().datetime({ offset: true }).optional(),
})

export const versionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Cursor: returns versions with a lower number than this. */
  beforeVersion: z.coerce.number().int().min(1).optional(),
})

export const uuidParam = z.string().uuid()
export const versionParam = z.coerce.number().int().min(1)

/** Legacy localStorage app (or exported connector.json) for the one-time import. */
export const importConnectorsBody = z.object({
  connectors: z
    .array(
      z.object({
        // Legacy ids become import keys (idempotency).
        id: z.string().min(1).max(64),
        // Legacy data had no length limits: accept generously, truncate on import.
        name: z.string().max(1_000).optional(),
        description: z.string().max(10_000).optional(),
        connectorType: z.string().max(40).optional(),
        endpoint: z.string().max(2_048).optional(),
        parameters: z
          .array(
            z.object({
              id: z.string().optional(),
              key: z.string().max(1_000).default(''),
              value: z.string().max(10_000).nullable().optional(),
              type: z.enum(parameterType.enumValues).default('string'),
              required: z.boolean().default(false),
            }),
          )
          .max(200)
          .default([]),
      }),
    )
    .min(1)
    .max(500),
})
export type ImportConnectorsBody = z.infer<typeof importConnectorsBody>

export const metricsQuery = z.object({
  range: z.enum(['7d', '30d', '90d', 'all']).default('30d'),
  tz: z.string().max(64).optional(),
})

export const downloadsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  before: z.string().datetime({ offset: true }).optional(),
})

export const packageQuery = z.object({
  /** Include the generated README.md (default true). */
  readme: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
})
