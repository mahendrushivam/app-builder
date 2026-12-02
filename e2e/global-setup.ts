import { execSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BACKEND_HEALTH_URL = 'http://localhost:4000/api/health'

function sh(cmd: string, cwd: string): void {
  execSync(cmd, { cwd, stdio: 'inherit' })
}

async function waitFor(url: string, timeoutMs: number): Promise<boolean> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      // backend not reachable yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  return false
}

// E2E tests exercise the real login backend (Express + Drizzle + Postgres),
// not a mock — so this brings Postgres up and migrated before anything
// else, then confirms the backend is reachable.
export default async function globalSetup(): Promise<void> {
  console.log('[e2e] Starting Postgres via docker compose…')
  sh('docker compose up -d postgres', ROOT)

  console.log('[e2e] Waiting for Postgres to report healthy…')
  let healthy = false
  for (let i = 0; i < 40; i++) {
    try {
      const status = execSync(
        "docker inspect -f '{{.State.Health.Status}}' app-builder-postgres",
      )
        .toString()
        .trim()
      if (status === 'healthy') {
        healthy = true
        break
      }
    } catch {
      // container may not exist yet on the first iteration
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  if (!healthy) {
    throw new Error('Postgres did not become healthy in time (app-builder-postgres).')
  }

  console.log('[e2e] Applying database migrations…')
  sh('npm run db:migrate', path.join(ROOT, 'server'))

  console.log(`[e2e] Waiting for the auth backend at ${BACKEND_HEALTH_URL}…`)
  const backendUp = await waitFor(BACKEND_HEALTH_URL, 15_000)
  if (!backendUp) {
    throw new Error(
      `Backend not reachable at ${BACKEND_HEALTH_URL}. Start it with: cd server && npm run dev`,
    )
  }
  console.log('[e2e] Backend is up. Proceeding with tests.')
}
