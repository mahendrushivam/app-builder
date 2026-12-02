// One-off / cron entry point: `npm run db:archive-versions`.
// Acts as system_default and honours VERSION_RETENTION_DAYS (default 7, max 14).
import 'dotenv/config'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import * as schema from './schema.js'
import { archiveExpiredVersions } from './versioning.js'
import { versionRetentionDays } from '../config/retention.js'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is not set')

const client = postgres(connectionString, { max: 1, onnotice: () => {} })
try {
  const days = versionRetentionDays()
  const archived = await archiveExpiredVersions(drizzle(client, { schema }), days)
  console.log(`Archived ${archived} connector version(s) older than ${days} day(s)`)
} finally {
  await client.end()
}
