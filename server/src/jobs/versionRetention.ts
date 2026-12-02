import { archiveExpiredVersions } from '../db/versioning.js'
import type { Database } from '../db/versioning.js'

export interface RetentionJobOptions {
  retentionDays: number
  /** How often to run. Default: hourly. */
  intervalMs?: number
  log?: (message: string) => void
}

/**
 * Archives expired connector versions on startup and then every
 * `intervalMs`. Safe to run on several instances: the DB function takes an
 * advisory lock, so concurrent runs are no-ops. Returns a stop function.
 */
export function startVersionRetentionJob(db: Database, options: RetentionJobOptions): () => void {
  const { retentionDays, intervalMs = 60 * 60 * 1000, log = console.log } = options

  async function run() {
    try {
      const archived = await archiveExpiredVersions(db, retentionDays)
      if (archived > 0) {
        log(`[retention] archived ${archived} connector version(s) older than ${retentionDays} day(s)`)
      }
    } catch (err) {
      log(`[retention] archive failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  void run()
  const timer = setInterval(run, intervalMs)
  timer.unref()
  return () => clearInterval(timer)
}
