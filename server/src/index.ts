import 'dotenv/config'
import { loadConfig } from './config/env.js'
import { db } from './db/client.js'
import { createApp } from './app.js'
import { startVersionRetentionJob } from './jobs/versionRetention.js'

// Validate every setting before accepting traffic (throws on a bad value).
const config = loadConfig()

const app = createApp({
  db,
  jwtSecret: config.jwtSecret,
  secretsKey: config.secretsKey,
  corsOrigins: config.corsOrigins,
})

app.listen(config.port, () => {
  console.log(`App Builder server listening on http://localhost:${config.port}`)
  startVersionRetentionJob(db, { retentionDays: config.versionRetentionDays })
  console.log(
    `[retention] archiving non-current connector versions after ${config.versionRetentionDays} day(s)`,
  )
})
