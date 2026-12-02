import { z } from 'zod'
import { versionRetentionDays } from './retention.js'
import { parseSecretsKey } from '../lib/secrets.js'

const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is not set'),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is not set'),
  PORT: z.coerce.number().int().positive().default(4000),
  SECRETS_KEY: z.string().min(1, 'SECRETS_KEY is not set (see server/.env.example)'),
  /** Comma-separated origins allowed to call the API. */
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
})

export interface ServerConfig {
  databaseUrl: string
  jwtSecret: string
  port: number
  secretsKey: Buffer
  corsOrigins: string[]
  versionRetentionDays: number
}

/** Validates the whole environment up front so a bad value stops startup. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    throw new Error(`Invalid server configuration: ${parsed.error.issues.map((i) => i.message).join('; ')}`)
  }
  const e = parsed.data
  return {
    databaseUrl: e.DATABASE_URL,
    jwtSecret: e.JWT_SECRET,
    port: e.PORT,
    secretsKey: parseSecretsKey(e.SECRETS_KEY),
    corsOrigins: e.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
    versionRetentionDays: versionRetentionDays(env),
  }
}
