import { Suspense, lazy, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ToastProvider } from './ui'
import { ApiError } from './api/client'
import RequireAuth from './components/RequireAuth.tsx'
import NavBar from './components/NavBar.tsx'
import LoginPage from './pages/LoginPage.tsx'
import DashboardPage from './pages/DashboardPage.tsx'
import { Skeleton } from './ui'

// Route-level code splitting: charting (recharts) and the connector editor
// (drag-and-drop) load only when those pages are opened.
const AnalyticsPage = lazy(() => import('./pages/AnalyticsPage.tsx'))
const AppDetailPage = lazy(() => import('./pages/AppDetailPage.tsx'))

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Retry only what a retry can fix: network errors and 5xx, twice.
        retry: (failureCount, error) =>
          failureCount < 2 && (!(error instanceof ApiError) || error.status === 0 || error.status >= 500),
        staleTime: 10_000,
      },
    },
  })
}

/** The next user must never see the previous user's cached data. */
function ClearCacheOnLogout() {
  const { session } = useAuth()
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!session) queryClient.clear()
  }, [session, queryClient])
  return null
}

function AuthenticatedLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <NavBar />
      <main className="page">{children}</main>
    </RequireAuth>
  )
}

function AnalyticsFallback() {
  const { t } = useTranslation()
  return <p className="muted">{t('common.loadingAnalytics')}</p>
}

function DetailFallback() {
  const { t } = useTranslation()
  return <Skeleton rows={6} label={t('appDetail.loading')} />
}

/** Old links (/apps/:id) keep working after the App → Connector rename. */
function LegacyAppRedirect() {
  const { id } = useParams<{ id: string }>()
  return <Navigate to={`/connectors/${id}`} replace />
}

export default function App({ queryClient }: { queryClient?: QueryClient }) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <ClearCacheOnLogout />
        <ToastProvider>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<AuthenticatedLayout><DashboardPage /></AuthenticatedLayout>} />
            <Route
              path="/connectors/:id"
              element={
                <AuthenticatedLayout>
                  <Suspense fallback={<DetailFallback />}>
                    <AppDetailPage />
                  </Suspense>
                </AuthenticatedLayout>
              }
            />
            <Route path="/apps/:id" element={<LegacyAppRedirect />} />
            <Route
              path="/analytics"
              element={
                <AuthenticatedLayout>
                  <Suspense fallback={<AnalyticsFallback />}>
                    <AnalyticsPage />
                  </Suspense>
                </AuthenticatedLayout>
              }
            />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
