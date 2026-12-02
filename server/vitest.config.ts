import { defineConfig } from 'vitest/config'

// Server tests run against a real Postgres (docker compose / DATABASE_URL).
// global-setup creates a throwaway database, applies the real migrations to
// it, and drops it afterwards, so your dev data is never touched.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    globalSetup: ['./src/test/global-setup.ts'],
    // Files share one database and some tests take table-level locks
    // (TRUNCATE / DROP INDEX in a rolled-back transaction), so run files
    // sequentially to avoid cross-file lock contention.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
})
