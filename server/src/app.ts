import express from 'express'
import cors from 'cors'
import type { Database } from './db/versioning.js'
import { authRouter } from './routes/auth.js'
import { connectorsRouter } from './routes/connectors.js'
import { analyticsRouter } from './routes/analytics.js'
import { metricsRouter } from './routes/metrics.js'
import { requireAuth } from './middleware/requireAuth.js'
import { errorHandler } from './http/errors.js'

export interface AppDeps {
  db: Database
  jwtSecret: string
  secretsKey: Buffer
  corsOrigins: string[]
}

/** Builds the Express app without listening (index.ts listens; tests use supertest). */
export function createApp({ db, jwtSecret, secretsKey, corsOrigins }: AppDeps) {
  const app = express()
  app.disable('x-powered-by')
  // Downloads set the file name in Content-Disposition; let the browser read it.
  app.use(cors({ origin: corsOrigins, exposedHeaders: ['Content-Disposition', 'X-Connector-Version'] }))
  // The one-time import carries a whole browser's worth of connectors.
  app.use('/api/connectors/import', express.json({ limit: '5mb' }))
  // A save can carry up to 10 scripts of 64 KB each.
  app.use('/api/connectors', express.json({ limit: '1mb' }))
  app.use(express.json({ limit: '256kb' }))

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true })
  })

  app.use('/api/auth', authRouter({ db, jwtSecret }))

  const auth = requireAuth(db, jwtSecret)
  const deps = { db, secretsKey }
  app.use('/api/connectors', auth, connectorsRouter(deps))
  app.use('/api/analytics', auth, analyticsRouter(deps))
  app.use('/api/metrics', auth, metricsRouter(deps))

  app.use('/api', (_req, res) => {
    res.status(404).json({ code: 'not_found', error: 'No such endpoint' })
  })
  app.use(errorHandler)
  return app
}
