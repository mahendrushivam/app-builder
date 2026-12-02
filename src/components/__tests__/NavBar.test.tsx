import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import NavBar from '../NavBar'
import LoginPage from '../../pages/LoginPage'
import { AuthProvider } from '../../context/AuthContext'
import { mockAuthApi, seedStoredSession } from '../../test/mockAuthApi'

function renderNavBar(route = '/') {
  return render(
    <MemoryRouter initialEntries={[route]}>
      <AuthProvider>
        <NavBar />
      </AuthProvider>
    </MemoryRouter>,
  )
}

describe('NavBar', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the signed-in username once the session is verified', async () => {
    mockAuthApi([{ username: 'shivam', password: 'x' }])
    seedStoredSession('shivam')
    renderNavBar()
    expect(await screen.findByText('Signed in as shivam')).toBeInTheDocument()
  })

  it('shows no username when signed out', async () => {
    mockAuthApi([])
    renderNavBar()
    await screen.findByRole('button', { name: 'Log out' })
    expect(screen.queryByText(/Signed in as/)).not.toBeInTheDocument()
  })

  it('renders Connectors and Analytics navigation links', async () => {
    mockAuthApi([])
    renderNavBar()
    expect(screen.getByRole('link', { name: 'Connectors' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeInTheDocument()
    await screen.findByRole('button', { name: 'Log out' })
  })

  it('logs out via /login (so unsaved-changes guards can intervene), which clears the session', async () => {
    mockAuthApi([{ username: 'shivam', password: 'x' }])
    seedStoredSession('shivam')
    render(
      <MemoryRouter initialEntries={['/']}>
        <AuthProvider>
          <Routes>
            <Route path="/" element={<NavBar />} />
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    )
    await screen.findByText('Signed in as shivam')
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(await screen.findByLabelText('Username')).toBeInTheDocument()
    expect(localStorage.getItem('app-builder:session')).toBeNull()
  })

  it('switches the displayed language via the language select', async () => {
    mockAuthApi([{ username: 'shivam', password: 'x' }])
    seedStoredSession('shivam')
    renderNavBar()
    await screen.findByText('Signed in as shivam')

    await userEvent.selectOptions(screen.getByLabelText('Language'), 'es')

    expect(screen.getByRole('link', { name: 'Conectores' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Analítica' })).toBeInTheDocument()
    expect(screen.getByText('Conectado como shivam')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cerrar sesión' })).toBeInTheDocument()
  })

  it('exposes a menu toggle (used below 720px) with aria-expanded state', async () => {
    mockAuthApi([])
    renderNavBar()
    const toggle = screen.getByRole('button', { name: 'Menu' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAttribute('aria-controls', 'navbar-collapsible')
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await screen.findByRole('button', { name: 'Log out' })
  })
})
