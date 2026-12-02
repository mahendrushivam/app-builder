import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { Button, Select } from '../ui'
import { useAuth } from '../context/AuthContext'
import { SUPPORTED_LANGUAGES } from '../i18n'
import type { SupportedLanguage } from '../i18n'
import { LOGOUT_STATE } from '../hooks/useUnsavedChangesGuard'

const LANGUAGE_LABELS: Record<SupportedLanguage, string> = {
  en: 'English',
  es: 'Español',
}

export default function NavBar() {
  const { t, i18n } = useTranslation()
  const { session } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)

  // Collapse the mobile menu after navigating.
  useEffect(() => setMenuOpen(false), [location.pathname])

  return (
    <header className={`navbar ${menuOpen ? 'navbar-open' : ''}`}>
      <div className="navbar-left">
        <Link to="/" className="navbar-brand">
          <span className="navbar-logo" aria-hidden="true">A</span>
          {t('common.appName')}
        </Link>
        <button
          type="button"
          className="navbar-menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="navbar-collapsible"
          aria-label={t('common.menu')}
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? '×' : '☰'}
        </button>
      </div>
      <div className="navbar-collapsible" id="navbar-collapsible">
        <nav className="navbar-links" aria-label={t('common.mainNavigation')}>
          <NavLink to="/" end className={navLinkClass}>
            {t('common.connectors')}
          </NavLink>
          <NavLink to="/analytics" className={navLinkClass}>
            {t('common.analytics')}
          </NavLink>
        </nav>
        <div className="navbar-right">
          <Select
            aria-label={t('common.language')}
            value={i18n.language}
            onChange={(e) => i18n.changeLanguage(e.target.value)}
            className="navbar-lang-select"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {LANGUAGE_LABELS[lang]}
              </option>
            ))}
          </Select>
          {session && (
            <span className="navbar-user">{t('common.signedInAs', { username: session.username })}</span>
          )}
          {/* Logging out is a navigation first, so unsaved edits get the same
              "Leave without saving?" prompt; LoginPage then ends the session. */}
          <Button variant="ghost" onClick={() => navigate('/login', { state: LOGOUT_STATE })}>
            {t('common.logOut')}
          </Button>
        </div>
      </div>
    </header>
  )
}

function navLinkClass({ isActive }: { isActive: boolean }) {
  return `navbar-link ${isActive ? 'active' : ''}`
}
