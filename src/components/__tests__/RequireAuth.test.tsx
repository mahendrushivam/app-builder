import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import RequireAuth from '../RequireAuth'
import { AuthProvider } from '../../context/AuthContext'
import { mockAuthApi, seedStoredSession } from '../../test/mockAuthApi'

function renderProtected(route = '/secret') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<div>Login screen</div>} />
          <Route
            path="/secret"
            element={
              <RequireAuth>
                <div>Secret content</div>
              </RequireAuth>
            }
          />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('RequireAuth', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows a loading state while verifying the session', async () => {
    mockAuthApi([])
    renderProtected()
    expect(screen.getByText('Checking session…')).toBeInTheDocument()
    await screen.findByText('Login screen')
  })

  it('redirects to /login when there is no session', async () => {
    mockAuthApi([])
    renderProtected()
    expect(await screen.findByText('Login screen')).toBeInTheDocument()
    expect(screen.queryByText('Secret content')).not.toBeInTheDocument()
  })

  it('renders the protected children when a session exists', async () => {
    mockAuthApi([{ username: 'shivam', password: 'x' }])
    seedStoredSession('shivam')
    renderProtected()
    expect(await screen.findByText('Secret content')).toBeInTheDocument()
  })

  it('redirects when the stored token is rejected by the backend', async () => {
    mockAuthApi([])
    seedStoredSession('shivam')
    renderProtected()
    expect(await screen.findByText('Login screen')).toBeInTheDocument()
  })
})
