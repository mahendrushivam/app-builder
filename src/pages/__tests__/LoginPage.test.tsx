import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import LoginPage from '../LoginPage'
import { AuthProvider } from '../../context/AuthContext'
import { mockAuthApi, seedStoredSession } from '../../test/mockAuthApi'

function renderLogin() {
  return render(
    <MemoryRouter initialEntries={['/login']}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<div>Dashboard</div>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('LoginPage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows a validation error when submitted empty', async () => {
    mockAuthApi([])
    renderLogin()
    await screen.findByRole('button', { name: 'Log in' })
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(screen.getByText('Enter a username and password to continue.')).toBeInTheDocument()
  })

  it('logs in and navigates to the dashboard on valid submit', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    renderLogin()
    await userEvent.type(await screen.findByLabelText('Username'), 'shivam')
    await userEvent.type(screen.getByLabelText('Password'), 'password123')
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
  })

  it('shows a localized error message on invalid credentials', async () => {
    mockAuthApi([{ username: 'shivam', password: 'password123' }])
    renderLogin()
    await userEvent.type(await screen.findByLabelText('Username'), 'shivam')
    await userEvent.type(screen.getByLabelText('Password'), 'wrong-password')
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
    expect(await screen.findByText('Invalid username or password.')).toBeInTheDocument()
  })

  it('switches to register mode and creates a new account', async () => {
    mockAuthApi([])
    renderLogin()
    await userEvent.click(await screen.findByText("Don't have an account? Sign up"))
    await userEvent.type(screen.getByLabelText('Username'), 'newuser')
    await userEvent.type(screen.getByLabelText('Password'), 'password123')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
  })

  it('redirects away from the login screen when already signed in', async () => {
    mockAuthApi([{ username: 'shivam', password: 'x' }])
    seedStoredSession('shivam')
    renderLogin()
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
  })
})
