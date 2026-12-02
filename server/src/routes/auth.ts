import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { eq } from 'drizzle-orm'
import { users } from '../db/schema.js'
import type { Database } from '../db/versioning.js'
import { credentialsSchema } from '../schemas/auth.js'
import { currentUser, requireAuth } from '../middleware/requireAuth.js'

export interface AuthDeps {
  db: Database
  jwtSecret: string
}

export function authRouter({ db, jwtSecret }: AuthDeps): Router {
  const router = Router()

  function signToken(userId: number, username: string): string {
    return jwt.sign({ sub: userId, username }, jwtSecret, { expiresIn: '7d' })
  }

  router.post('/register', async (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({
        code: 'validation_error',
        error: parsed.error.issues[0]?.message ?? 'Invalid request',
      })
      return
    }

    const { username, password } = parsed.data
    const existing = await db.query.users.findFirst({ where: eq(users.username, username) })
    if (existing) {
      res.status(409).json({ code: 'username_taken', error: 'Username is already taken' })
      return
    }

    const passwordHash = await bcrypt.hash(password, 10)
    const [user] = await db.insert(users).values({ username, passwordHash }).returning()
    res.status(201).json({ token: signToken(user.id, user.username), username: user.username })
  })

  router.post('/login', async (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ code: 'invalid_credentials', error: 'Invalid username or password' })
      return
    }

    const { username, password } = parsed.data
    const user = await db.query.users.findFirst({ where: eq(users.username, username) })
    // System accounts (e.g. system_default) are actors for maintenance jobs only.
    if (!user || user.isSystem) {
      res.status(401).json({ code: 'invalid_credentials', error: 'Invalid username or password' })
      return
    }

    const valid = await bcrypt.compare(password, user.passwordHash)
    if (!valid) {
      res.status(401).json({ code: 'invalid_credentials', error: 'Invalid username or password' })
      return
    }

    res.json({ token: signToken(user.id, user.username), username: user.username })
  })

  router.get('/me', requireAuth(db, jwtSecret), (req, res) => {
    res.json({ username: currentUser(req).username })
  })

  return router
}
