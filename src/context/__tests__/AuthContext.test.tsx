import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthProvider, useAuth } from '../AuthContext'
import { mockAuthApi } from '../../test/mockAuthApi'

function Probe() {
  const { session, isLoading, login, register, logout } = useAuth()
  return (
    <div>
      <span>
        {isLoading ? 'Loading' : session ? `Signed in as ${session.username}` : 'Signed out'}
      </span>
      <button onClick={() => login('shivam', 'password123')}>Login</button>
      <button onClick={() => register('newuser', 'password123')}>Register</button>
      <button onClick={logout}>Logout</button>
    </div>
  )
}

describe('AuthContext', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('throws when useAuth is used outside a provider', () => {
    function BadProbe() {
      useAuth()
      return null
    }
    expect(() => render(<BadProbe />)).toThrow(/useAuth must be used within an AuthProvider/)
  })

  it('starts signed out once verification settles when there is no stored session', async () => {
    mockAuthApi([])
    render(<AuthProvider><Probe /></AuthProvider>)
    expect(await screen.findByText('Signed out')).toBeInTheDocument()
  })

  it('updates state and localStorage on login, and clears both on logout', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    render(<AuthProvider><Probe /></AuthProvider>)
    await screen.findByText('Signed out')

    await userEvent.click(screen.getByRole('button', { name: 'Login' }))
    expect(await screen.findByText('Signed in as shivam')).toBeInTheDocument()
    expect(localStorage.getItem('app-builder:session')).toContain('shivam')

    await userEvent.click(screen.getByRole('button', { name: 'Logout' }))
    expect(screen.getByText('Signed out')).toBeInTheDocument()
    expect(localStorage.getItem('app-builder:session')).toBeNull()
  })

  it('registers a new account and signs it in', async () => {
    mockAuthApi([])
    render(<AuthProvider><Probe /></AuthProvider>)
    await screen.findByText('Signed out')

    await userEvent.click(screen.getByRole('button', { name: 'Register' }))
    expect(await screen.findByText('Signed in as newuser')).toBeInTheDocument()
  })
})
