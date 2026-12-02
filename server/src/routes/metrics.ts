import { Router } from 'express'
import { metricsQuery } from '../schemas/connectors.js'
import { workspaceDownloadMetrics } from '../services/metrics.js'
import type { ServiceDeps } from '../services/connectors.js'

/** Workspace-wide metrics (Analytics → Downloads). */
export function metricsRouter(deps: ServiceDeps): Router {
  const router = Router()
  router.get('/downloads', async (req, res) => {
    const q = metricsQuery.parse(req.query)
    res.json(await workspaceDownloadMetrics(deps.db, q.range, q.tz))
  })
  return router
}
