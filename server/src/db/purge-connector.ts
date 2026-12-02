// Admin entry point: `npm run db:purge-connector -- <connector-uuid>`.
// Permanently deletes a connector and ALL its history, acting as
// system_default (e.g. when the creator has left). Irreversible.
import 'dotenv/config'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import * as schema from './schema.js'
import { purgeConnector, withSystemActor } from './versioning.js'

const [connectorId] = process.argv.slice(2)
if (!connectorId || !/^[0-9a-f-]{36}$/i.test(connectorId)) {
  console.error('Usage: npm run db:purge-connector -- <connector-uuid>')
  process.exit(1)
}
const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is not set')

const client = postgres(connectionString, { max: 1, onnotice: () => {} })
try {
  await withSystemActor(drizzle(client, { schema }), (tx) => purgeConnector(tx, connectorId))
  console.log(`Purged connector ${connectorId} and all of its history`)
} finally {
  await client.end()
}
