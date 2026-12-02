/** Recommended retention (review 1/2 decision): 7 days. */
export const DEFAULT_VERSION_RETENTION_DAYS = 7
/** Upper limit (review 2 decision): never keep archived-able content longer than 14 days. */
export const MAX_VERSION_RETENTION_DAYS = 14

/**
 * Reads VERSION_RETENTION_DAYS: how long non-current connector versions keep
 * their content before being archived. Each connector's current version is
 * never archived. Fails fast on invalid values so a typo can't silently
 * disable or widen retention.
 */
export function versionRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.VERSION_RETENTION_DAYS?.trim()
  if (!raw) return DEFAULT_VERSION_RETENTION_DAYS
  const days = Number(raw)
  if (!Number.isInteger(days) || days < 1 || days > MAX_VERSION_RETENTION_DAYS) {
    throw new Error(
      `VERSION_RETENTION_DAYS must be a whole number of days from 1 to ${MAX_VERSION_RETENTION_DAYS} (recommended ${DEFAULT_VERSION_RETENTION_DAYS}), got "${raw}"`,
    )
  }
  return days
}
