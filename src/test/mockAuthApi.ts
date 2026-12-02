import { vi } from 'vitest'

interface SeedUser {
  username: string
  password: string
}

function jsonResponse(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// Stubs global fetch to emulate the real auth API's contract (register,
// login, me) in memory, so component/context tests never touch the network
// or require the real backend to be running — that's what the Playwright
// E2E suite is for.
export function mockAuthApi(seed: SeedUser[] = []) {
  const users = new Map(seed.map((u) => [u.username, u.password]))

  const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const href = url.toString()
    const body = init?.body ? JSON.parse(init.body as string) : {}

    if (href.endsWith('/api/auth/register')) {
      if (users.has(body.username)) {
        return jsonResponse(409, { code: 'username_taken', error: 'Username is already taken' })
      }
      users.set(body.username, body.password)
      return jsonResponse(201, { token: `token-${body.username}`, username: body.username })
    }

    if (href.endsWith('/api/auth/login')) {
      const storedPassword = users.get(body.username)
      if (storedPassword === undefined || storedPassword !== body.password) {
        return jsonResponse(401, {
          code: 'invalid_credentials',
          error: 'Invalid username or password',
        })
      }
      return jsonResponse(200, { token: `token-${body.username}`, username: body.username })
    }

    if (href.endsWith('/api/auth/me')) {
      const headers = init?.headers as Record<string, string> | undefined
      const match = headers?.Authorization?.match(/^Bearer token-(.+)$/)
      if (!match || !users.has(match[1])) {
        return jsonResponse(401, { error: 'Invalid or expired token' })
      }
      return jsonResponse(200, { username: match[1] })
    }

    return jsonResponse(404, { error: 'Not found' })
  })

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

// Writes a session directly to localStorage in the shape mockAuthApi's /me
// endpoint recognizes, so tests that only need a signed-in user (rather
// than exercising the login/register flow itself) can skip the network
// round trip entirely.
export function seedStoredSession(username: string): void {
  localStorage.setItem(
    'app-builder:session',
    JSON.stringify({ username, token: `token-${username}` }),
  )
}
