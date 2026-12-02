import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  login as loginApi,
  logout as logoutApi,
  register as registerApi,
  verifySession,
} from '../auth'
import type { Session } from '../auth'
import { UNAUTHORIZED_EVENT } from '../api/client'

interface AuthContextValue {
  session: Session | null
  isLoading: boolean
  login: (username: string, password: string) => Promise<void>
  register: (username: string, password: string) => Promise<void>
  logout: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let active = true
    verifySession().then((verified) => {
      if (active) {
        setSession(verified)
        setIsLoading(false)
      }
    })
    return () => {
      active = false
    }
  }, [])

  // Any API call rejected with 401 (expired/revoked token) ends the session;
  // RequireAuth then redirects to /login.
  useEffect(() => {
    function handleUnauthorized() {
      logoutApi()
      setSession(null)
    }
    window.addEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, handleUnauthorized)
  }, [])

  const logout = useCallback(() => {
    logoutApi()
    setSession(null)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      isLoading,
      login: async (username, password) => {
        setSession(await loginApi(username, password))
      },
      register: async (username, password) => {
        setSession(await registerApi(username, password))
      },
      logout,
    }),
    [session, isLoading, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
