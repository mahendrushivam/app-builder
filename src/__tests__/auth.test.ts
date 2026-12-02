import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthError, getSession, login, logout, register, verifySession } from '../auth'
import { mockAuthApi, seedStoredSession } from '../test/mockAuthApi'

describe('auth', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns null when no session exists', () => {
    expect(getSession()).toBeNull()
  })

  it('logs in and persists the session on success', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    const session = await login('shivam', 'password123')
    expect(session).toEqual({ username: 'shivam', token: 'token-shivam' })
    expect(getSession()).toEqual({ username: 'shivam', token: 'token-shivam' })
  })

  it('throws an AuthError with the server message on invalid credentials', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    await expect(login('shivam', 'wrong-password')).rejects.toBeInstanceOf(AuthError)
    await expect(login('shivam', 'wrong-password')).rejects.toThrow(
      'Invalid username or password',
    )
    expect(getSession()).toBeNull()
  })

  it('registers a new account and persists the session', async () => {
    mockAuthApi([])
    const session = await register('newuser', 'password123')
    expect(session).toEqual({ username: 'newuser', token: 'token-newuser' })
    expect(getSession()).toEqual({ username: 'newuser', token: 'token-newuser' })
  })

  it('throws an AuthError when registering an already-taken username', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    await expect(register('shivam', 'another-password')).rejects.toThrow(
      'Username is already taken',
    )
  })

  it('clears the session on logout', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    await login('shivam', 'password123')
    logout()
    expect(getSession()).toBeNull()
  })

  it('treats corrupt stored data as no session', () => {
    localStorage.setItem('app-builder:session', 'not json')
    expect(getSession()).toBeNull()
  })

  describe('verifySession', () => {
    it('returns null without calling the network when nothing is stored', async () => {
      const fetchMock = mockAuthApi([])
      expect(await verifySession()).toBeNull()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('returns the stored session when the token is still valid', async () => {
      mockAuthApi([{ username: 'shivam', password: 'x' }])
      seedStoredSession('shivam')
      expect(await verifySession()).toEqual({ username: 'shivam', token: 'token-shivam' })
    })

    it('clears and returns null when the token is rejected', async () => {
      mockAuthApi([])
      localStorage.setItem(
        'app-builder:session',
        JSON.stringify({ username: 'shivam', token: 'stale-token' }),
      )
      expect(await verifySession()).toBeNull()
      expect(getSession()).toBeNull()
    })

    it('keeps the cached session when the backend is unreachable', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
      seedStoredSession('shivam')
      expect(await verifySession()).toEqual({ username: 'shivam', token: 'token-shivam' })
      expect(getSession()).toEqual({ username: 'shivam', token: 'token-shivam' })
    })
  })
})
