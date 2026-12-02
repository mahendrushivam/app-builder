import { render } from '@testing-library/react'
import { Outlet, RouterProvider, createMemoryRouter } from 'react-router-dom'
import type { RouteObject } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '../context/AuthContext'
import { ToastProvider } from '../ui'

export function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  })
}

/**
 * Renders `routes` inside a data router (needed for useBlocker) with the
 * app's providers. Returns the router so tests can assert on location.
 */
export function renderRoutes(routes: RouteObject[], initialEntries: string[] = ['/']) {
  const queryClient = createTestQueryClient()
  const router = createMemoryRouter(
    [
      {
        element: (
          <QueryClientProvider client={queryClient}>
            <AuthProvider>
              <ToastProvider>
                <Outlet />
              </ToastProvider>
            </AuthProvider>
          </QueryClientProvider>
        ),
        children: routes,
      },
    ],
    { initialEntries },
  )
  return { router, queryClient, ...render(<RouterProvider router={router} />) }
}
