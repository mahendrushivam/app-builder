import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, UNAUTHORIZED_EVENT, apiRequest, buildUrl } from '../client'

const respond = (status: number, body?: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status })))

describe('apiRequest', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('sends the bearer token and JSON body, and parses the response', async () => {
    localStorage.setItem('app-builder:session', JSON.stringify({ username: 'a', token: 'tok' }))
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await apiRequest('/api/x', { method: 'POST', body: { a: 1 } })).toEqual({ ok: 1 })
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.headers).toEqual({ Authorization: 'Bearer tok', 'Content-Type': 'application/json' })
    expect(init.body).toBe('{"a":1}')
  })

  it('turns { code, error } responses into ApiError with the body kept', async () => {
    respond(409, { code: 'conflict', error: 'Changed', currentVersion: 4 })
    const err = await apiRequest('/api/x').catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 409, code: 'conflict', message: 'Changed', body: { currentVersion: 4 } })
  })

  it('announces 401s so the session can be cleared', async () => {
    respond(401, { code: 'unauthorized', error: 'expired' })
    const listener = vi.fn()
    window.addEventListener(UNAUTHORIZED_EVENT, listener)
    await apiRequest('/api/x').catch(() => {})
    window.removeEventListener(UNAUTHORIZED_EVENT, listener)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('maps network failures to code network_error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(apiRequest('/api/x')).rejects.toMatchObject({ status: 0, code: 'network_error' })
  })

  it('returns undefined for 204 No Content', async () => {
    respond(204)
    expect(await apiRequest('/api/x', { method: 'DELETE' })).toBeUndefined()
  })
})

describe('buildUrl', () => {
  it('drops empty query values', () => {
    expect(buildUrl('/api/connectors', { search: 'a b', type: undefined, page: 2, status: '' })).toBe(
      'http://localhost:4000/api/connectors?search=a+b&page=2',
    )
  })
})
