import { getSession } from '../auth'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000'

/** Fired when the API rejects our token; AuthContext logs out in response. */
export const UNAUTHORIZED_EVENT = 'app-builder:unauthorized'

/**
 * A non-2xx API response. `code` is the stable machine code from the server
 * ({ code, error } contract) that the UI maps to localized text.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

type QueryValue = string | number | boolean | undefined | null

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
  body?: unknown
  query?: Record<string, QueryValue>
  signal?: AbortSignal
}

export function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const url = new URL(`${API_URL}${path}`)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value))
  }
  return url.toString()
}

export async function apiRequest<T>(path: string, { method = 'GET', body, query, signal }: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {}
  const token = getSession()?.token
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetch(buildUrl(path, query), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    })
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    throw new ApiError(0, 'network_error', 'Could not reach the server')
  }

  if (res.status === 204) return undefined as T
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    throw new ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'internal_error',
      typeof data.error === 'string' ? data.error : 'Request failed',
      data,
    )
  }
  return data as T
}

export interface DownloadedFile {
  blob: Blob
  filename: string
  version: number | null
}

/** The file name from `Content-Disposition: attachment; filename="…"`. */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  const match = header?.match(/filename="([^"]+)"/)
  return match?.[1] ?? fallback
}

/**
 * Downloads a file from the API. A plain <a href> can't send the bearer
 * token, so fetch it as a blob; the server records the download once the
 * response completes.
 */
export async function apiDownload(path: string, query?: Record<string, QueryValue>, fallbackName = 'download'): Promise<DownloadedFile> {
  const headers: Record<string, string> = {}
  const token = getSession()?.token
  if (token) headers.Authorization = `Bearer ${token}`
  let res: Response
  try {
    res = await fetch(buildUrl(path, query), { headers })
  } catch {
    throw new ApiError(0, 'network_error', 'Could not reach the server')
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    throw new ApiError(
      res.status,
      typeof data.code === 'string' ? data.code : 'internal_error',
      typeof data.error === 'string' ? data.error : 'Download failed',
      data,
    )
  }
  const version = res.headers.get('X-Connector-Version')
  return {
    blob: await res.blob(),
    filename: filenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName),
    version: version ? Number(version) : null,
  }
}
