import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import App from '../App'
import { installFakeApi, type FakeApi } from '../test/fakeApi'
import { seedStoredSession } from '../test/mockAuthApi'
import { createTestQueryClient } from '../test/render'
import { PRELOAD_TIMEOUT_MS, preloadLazy } from '../test/preloadLazy'

beforeAll(() => preloadLazy('appDetailPage', 'analyticsPage', 'downloadsPanel', 'codeEditor'), PRELOAD_TIMEOUT_MS)

// Same shape as main.tsx: a data router (needed for useBlocker) around App.
function renderApp(path = '/') {
  const router = createMemoryRouter([{ path: '*', element: <App queryClient={createTestQueryClient()} /> }], {
    initialEntries: [path],
  })
  render(<RouterProvider router={router} />)
  return router
}

async function logIn(username = 'shivam') {
  await userEvent.type(await screen.findByLabelText('Username'), username)
  await userEvent.type(screen.getByLabelText('Password'), 'password123')
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
}

let api: FakeApi

describe('App routing', () => {
  beforeEach(() => {
    localStorage.clear()
    api = installFakeApi(['shivam'])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('redirects an unauthenticated visitor at "/" to the login screen', async () => {
    renderApp()
    expect(await screen.findByRole('heading', { name: 'App Builder' })).toBeInTheDocument()
    expect(screen.getByLabelText('Username')).toBeInTheDocument()
  })

  it('logs in and reaches the connector list behind the nav bar', async () => {
    renderApp()
    await logIn()
    expect(await screen.findByRole('heading', { name: 'Feed connectors' })).toBeInTheDocument()
    expect(screen.getByText('Signed in as shivam')).toBeInTheDocument()
  })

  it('navigates to the lazy-loaded analytics route via the nav bar', { timeout: 20_000 }, async () => {
    renderApp()
    await logIn()
    await screen.findByRole('heading', { name: 'Feed connectors' })
    await userEvent.click(screen.getByRole('link', { name: 'Analytics' }))
    // The route lazy-loads recharts; a cold transform can take a few seconds.
    expect(await screen.findByRole('heading', { name: 'Analytics' }, { timeout: 15_000 })).toBeInTheDocument()
  })

  it('redirects legacy /apps/:id links to /connectors/:id', async () => {
    const router = renderApp('/apps/abc-123')
    // Unauthenticated, so it ends on login, remembering the *new* URL.
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(router.state.location.state).toEqual({ from: '/connectors/abc-123' })
  })

  it('asks before logging out with unsaved changes (review decision 4)', async () => {
    seedStoredSession('shivam')
    const c = api.seed({ name: 'Weather Feed' }, 'shivam')
    const router = renderApp(`/connectors/${c.id}`)
    const name = await screen.findByLabelText('Name')
    await userEvent.type(name, ' EU')

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Weather Feed EU')
    expect(localStorage.getItem('app-builder:session')).not.toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Save and leave' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
    expect(localStorage.getItem('app-builder:session')).toBeNull()
    expect(api.connectors.get(c.id)!.detail.name).toBe('Weather Feed EU')
  })

  it('logs out immediately when there is nothing unsaved', async () => {
    seedStoredSession('shivam')
    const router = renderApp('/')
    await screen.findByRole('heading', { name: 'Feed connectors' })
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(localStorage.getItem('app-builder:session')).toBeNull()
  })

  it('signs out when the API rejects the session (expired token)', async () => {
    localStorage.setItem('app-builder:session', JSON.stringify({ username: 'ghost', token: 'token-ghost' }))
    const router = renderApp('/')
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(localStorage.getItem('app-builder:session')).toBeNull()
  })
})
