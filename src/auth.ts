// Login is the one part of this app with a real backend: Express + Drizzle +
// Postgres (see server/), validated with Zod. Everything else (apps,
// parameters, analytics) stays client-only in localStorage.

const SESSION_KEY = 'app-builder:session'
const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000'

export interface Session {
  username: string
  token: string
}

export type AuthErrorCode = 'invalid_credentials' | 'username_taken' | 'validation_error' | null

export class AuthError extends Error {
  code: AuthErrorCode

  constructor(message: string, code: AuthErrorCode = null) {
    super(message)
    this.code = code
  }
}

function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return typeof parsed?.username === 'string' && typeof parsed?.token === 'string'
      ? parsed
      : null
  } catch {
    return null
  }
}

function writeSession(session: Session): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
}

export function getSession(): Session | null {
  return readSession()
}

async function credentialsRequest(path: string, username: string, password: string): Promise<Session> {
  const res = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new AuthError(
      typeof data.error === 'string' ? data.error : 'Request failed',
      typeof data.code === 'string' ? (data.code as AuthErrorCode) : null,
    )
  }
  const session: Session = { username: data.username, token: data.token }
  writeSession(session)
  return session
}

export function login(username: string, password: string): Promise<Session> {
  return credentialsRequest('/api/auth/login', username, password)
}

export function register(username: string, password: string): Promise<Session> {
  return credentialsRequest('/api/auth/register', username, password)
}

export function logout(): void {
  localStorage.removeItem(SESSION_KEY)
}

// Validates the locally stored session against the backend on load. A 401
// (expired/invalid token) clears the session; a network error (backend not
// running) keeps the cached session rather than forcing a logout.
export async function verifySession(): Promise<Session | null> {
  const stored = readSession()
  if (!stored) return null

  try {
    const res = await fetch(`${API_URL}/api/auth/me`, {
      headers: { Authorization: `Bearer ${stored.token}` },
    })
    if (!res.ok) {
      logout()
      return null
    }
    return stored
  } catch {
    return stored
  }
}
