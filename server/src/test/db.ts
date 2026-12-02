import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { eq, sql } from 'drizzle-orm'
import { inject } from 'vitest'
import * as schema from '../db/schema.js'
import { connectorParameters, connectors, connectorVersions, users } from '../db/schema.js'
import { withActor } from '../db/versioning.js'
import type { Database } from '../db/versioning.js'

export function connectTestDb() {
  const client = postgres(inject('testDatabaseUrl'), { max: 10, onnotice: () => {} })
  const db: Database = drizzle(client, { schema })
  return { db, client }
}

let userSeq = 0
export async function createUser(db: Database, name = 'user'): Promise<number> {
  const username = `${name}_${process.pid}_${Date.now()}_${userSeq++}`
  const [u] = await db.insert(users).values({ username, passwordHash: 'x' }).returning()
  return u.id
}

export interface ParamInput {
  key: string
  type?: 'string' | 'number' | 'boolean' | 'secret'
  required?: boolean
  value?: string
  secretCiphertext?: string
}

export function paramRows(connectorId: string, params: ParamInput[], startPosition = 0) {
  return params.map((p, i) => {
    const position = startPosition + i
    const type = p.type ?? 'string'
    return {
      connectorId,
      position,
      key: p.key,
      type,
      required: p.required ?? false,
      value: type === 'secret' ? null : (p.value ?? ''),
      secretCiphertext: type === 'secret' ? (p.secretCiphertext ?? null) : null,
    }
  })
}

/** Creates a connector + its parameters in one transaction (⇒ version 1). */
export async function createConnector(
  db: Database,
  userId: number,
  fields: Partial<typeof connectors.$inferInsert> = {},
  params: ParamInput[] = [],
): Promise<string> {
  return withActor(db, userId, async (tx) => {
    const [c] = await tx
      .insert(connectors)
      .values({
        name: 'Shopify Orders',
        connectorType: 'rest_api',
        endpoint: 'https://api.shop.com/orders',
        createdBy: userId,
        updatedBy: userId,
        ...fields,
      })
      .returning()
    if (params.length) await tx.insert(connectorParameters).values(paramRows(c.id, params))
    return c.id
  })
}

export function versionsOf(db: Database, connectorId: string) {
  return db
    .select()
    .from(connectorVersions)
    .where(eq(connectorVersions.connectorId, connectorId))
    .orderBy(connectorVersions.version)
}

export async function headOf(db: Database, connectorId: string) {
  const [row] = await db.select().from(connectors).where(eq(connectors.id, connectorId))
  return row
}

/** Extracts the SQLSTATE from a (possibly drizzle-wrapped) driver error. */
export function sqlState(err: unknown): string | undefined {
  for (let e: unknown = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code
  }
  return undefined
}

export async function expectSqlState(promise: Promise<unknown>, state: string) {
  let caught: unknown
  try {
    await promise
  } catch (err) {
    caught = err
  }
  if (!caught) throw new Error(`Expected SQLSTATE ${state}, but the operation succeeded`)
  const actual = sqlState(caught)
  if (actual !== state) {
    throw new Error(`Expected SQLSTATE ${state}, got ${actual}: ${String(caught)}`)
  }
}

export { sql }
