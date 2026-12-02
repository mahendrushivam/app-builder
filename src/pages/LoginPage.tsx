import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Button, Input } from '../ui'
import { useAuth } from '../context/AuthContext'
import { AuthError } from '../auth'

type Mode = 'login' | 'register'

export default function LoginPage() {
  const { t } = useTranslation()
  const { session, isLoading, login, register, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [mode, setMode] = useState<Mode>('login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  // "Log out" navigates here with { logout: true } (after the unsaved-changes
  // guard had its say); end the session now and drop the flag from history.
  const loggingOut = (location.state as { logout?: boolean } | null)?.logout === true
  useEffect(() => {
    if (!loggingOut) return
    logout()
    navigate('/login', { replace: true, state: null })
  }, [loggingOut, logout, navigate])

  if (isLoading) {
    return <p className="muted">{t('common.checkingSession')}</p>
  }

  if (session && !loggingOut) {
    const redirectTo = (location.state as { from?: string } | null)?.from ?? '/'
    return <Navigate to={redirectTo} replace />
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')

    if (!username.trim() || !password.trim()) {
      setError(t('login.validationError'))
      return
    }

    setSubmitting(true)
    try {
      if (mode === 'login') {
        await login(username, password)
      } else {
        await register(username, password)
      }
      navigate('/', { replace: true })
    } catch (err) {
      if (err instanceof AuthError) {
        const code = err.code
        setError(code ? t(`login.errors.${code}`, { defaultValue: err.message }) : err.message)
      } else {
        setError(t('login.networkError'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={handleSubmit}>
        <h1>{t('common.appName')}</h1>
        <p className="subtitle">
          {mode === 'login' ? t('login.titleSignIn') : t('login.titleRegister')}
        </p>

        <Input
          label={t('login.usernameLabel')}
          type="text"
          autoFocus
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={t('login.usernamePlaceholder')}
        />
        <Input
          label={t('login.passwordLabel')}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('login.passwordPlaceholder')}
        />

        {error && <p className="login-error">{error}</p>}

        <Button variant="primary" type="submit" block disabled={submitting}>
          {submitting ? t('login.pleaseWait') : mode === 'login' ? t('login.logIn') : t('login.createAccount')}
        </Button>

        <button
          type="button"
          className="login-switch"
          onClick={() => {
            setMode((m) => (m === 'login' ? 'register' : 'login'))
            setError('')
          }}
        >
          {mode === 'login' ? t('login.switchToRegister') : t('login.switchToLogin')}
        </button>

        <p className="login-note">{t('login.note')}</p>
      </form>
    </div>
  )
}
