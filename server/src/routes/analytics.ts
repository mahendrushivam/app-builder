import { Router } from 'express'
import { analyticsDataset } from '../services/connectors.js'
import type { ServiceDeps } from '../services/connectors.js'

export function analyticsRouter(deps: ServiceDeps): Router {
  const router = Router()
  router.get('/dataset', async (_req, res) => {
    res.json(await analyticsDataset(deps))
  })
  return router
}
