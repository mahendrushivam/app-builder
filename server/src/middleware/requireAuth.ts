import type { RequestHandler } from 'express'
import jwt from 'jsonwebtoken'
import { eq } from 'drizzle-orm'
import { users } from '../db/schema.js'
import type { Database } from '../db/versioning.js'

export interface AuthUser {
  id: number
  username: string
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser
    }
  }
}

/** The authenticated user; only call behind requireAuth. */
export function currentUser(req: Express.Request): AuthUser {
  if (!req.user) throw new Error('currentUser() used on a route without requireAuth')
  return req.user
}

/**
 * Verifies the Bearer JWT and loads the user, so deleted accounts and system
 * accounts (system_default) are rejected even with a still-valid token.
 */
export function requireAuth(db: Database, jwtSecret: string): RequestHandler {
  return async (req, res, next) => {
    const header = req.headers.authorization
    const token = header?.startsWith('Bearer ') ? header.slice(7) : null
    if (!token) {
      res.status(401).json({ code: 'unauthorized', error: 'Missing token' })
      return
    }
    let userId: number
    try {
      const payload = jwt.verify(token, jwtSecret)
      if (typeof payload === 'string' || payload.sub === undefined) throw new Error('bad payload')
      userId = Number(payload.sub)
      if (!Number.isInteger(userId)) throw new Error('bad subject')
    } catch {
      res.status(401).json({ code: 'unauthorized', error: 'Invalid or expired token' })
      return
    }
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) })
    if (!user || user.isSystem) {
      res.status(401).json({ code: 'unauthorized', error: 'Invalid or expired token' })
      return
    }
    req.user = { id: user.id, username: user.username }
    next()
  }
}
