import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CircleHelp, LogOut, Menu, QrCode, Search, Settings } from 'lucide-react'
import { authAPI, session, type AuthUser, type StudentNotification } from '../lib/api'
import type { MobileNavigationProps, Page } from './Sidebar'
import NotificationCenter from './NotificationCenter'
import ThemeToggle from './ThemeToggle'

interface StudentTopbarProps extends MobileNavigationProps {
  pageTitle: string
  eyebrow?: string
  onNavigate?: (page: Page) => void
  searchValue?: string
  onSearchChange?: (value: string) => void
  searchPlaceholder?: string
}

export default function StudentTopbar({
  pageTitle,
  eyebrow = 'YOUR PREPARATION',
  onNavigate,
  mobileNavOpen,
  onOpenMobileNav,
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Search tests, resources, subjects...',
}: StudentTopbarProps) {
  const [profileOpen, setProfileOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const profileMenuRef = useRef<HTMLDivElement>(null)
  const helpMenuRef = useRef<HTMLDivElement>(null)
  const user = session.get<AuthUser>()
  const profileName = user?.name?.trim() || 'Student'
  const nameParts = profileName.split(/\s+/).filter(Boolean)
  const initials = (nameParts.length > 1
    ? `${nameParts[0][0]}${nameParts[nameParts.length - 1][0]}`
    : nameParts[0].slice(0, 2)
  ).toUpperCase()
  const branchLabel = user?.branch
    ? `${user.branch}${user.batch ? ` · Batch ${user.batch}` : ''}`
    : user?.batch ? `Batch ${user.batch}` : 'MHT-CET student'

  useEffect(() => {
    if (!profileOpen && !helpOpen) return
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (event.target instanceof Node) {
        if (profileOpen && !profileMenuRef.current?.contains(event.target)) setProfileOpen(false)
        if (helpOpen && !helpMenuRef.current?.contains(event.target)) setHelpOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileOpen(false)
        setHelpOpen(false)
      }
    }
    document.addEventListener('mousedown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [profileOpen, helpOpen])

  const handleNotification = (notification: StudentNotification) => {
    if (notification.targetType && notification.targetId) {
      sessionStorage.setItem('cet:pending-notification-navigation', JSON.stringify({
        targetPage: notification.targetPage,
        targetType: notification.targetType,
        targetId: notification.targetId,
      }))
    }
    onNavigate?.(notification.targetPage as Page)
  }

  const handleLogout = async () => {
    setProfileOpen(false)
    try {
      await authAPI.logout()
    } catch (error) {
      console.warn('Logout failed; clearing the local session.', error)
    }
    session.clear()
    onNavigate?.('signin')
  }

  return (
    <header className="db-topbar student-topbar">
      <div className="db-topbar-left">
        <button
          type="button"
          className="db-mobile-menu-btn"
          onClick={onOpenMobileNav}
          aria-label="Open navigation"
          aria-expanded={mobileNavOpen}
          aria-controls="student-navigation-drawer"
        >
          <Menu size={20} aria-hidden="true" />
        </button>
        {onSearchChange && (
          <label className="db-search-wrap">
            <Search size={17} className="db-search-icon" aria-hidden="true" />
            <input
              className="db-search-input"
              placeholder={searchPlaceholder}
              type="search"
              value={searchValue ?? ''}
              onChange={event => onSearchChange(event.target.value)}
              aria-label={searchPlaceholder}
            />
          </label>
        )}
        {!onSearchChange && <span className="student-topbar-desktop-title">{pageTitle}</span>}
      </div>

      <div className="db-topbar-right">
        <ThemeToggle className="db-theme-toggle" />
        <button
          type="button"
          className="db-icon-btn"
          onClick={() => window.dispatchEvent(new CustomEvent('cet:open-qr'))}
          title="Open phone QR"
          aria-label="Open phone QR scanner"
        >
          <QrCode size={18} aria-hidden="true" />
        </button>
        <NotificationCenter onOpenNotification={handleNotification} onViewAll={() => onNavigate?.('notifications')} />
        <div className="db-menu-wrap" ref={helpMenuRef}>
          <button
            type="button"
            className="db-icon-btn"
            onClick={() => setHelpOpen(open => !open)}
            aria-label="Help and support"
            aria-expanded={helpOpen}
          >
            <CircleHelp size={18} aria-hidden="true" />
          </button>
          {helpOpen && (
            <div className="db-popover db-help-popover">
              <strong>How can we help?</strong>
              <p>Explore practice tests, subject sets, and previous-year papers.</p>
              <button type="button" onClick={() => { setHelpOpen(false); onNavigate?.('mocktests') }}>
                Browse practice <ArrowRight size={15} />
              </button>
            </div>
          )}
        </div>
        <div className="db-profile-wrap" ref={profileMenuRef}>
          <button
            type="button"
            className="db-profile-trigger"
            onClick={() => setProfileOpen(open => !open)}
            aria-expanded={profileOpen}
            aria-label="Open profile menu"
          >
            <span className="db-avatar" aria-hidden="true">{initials}</span>
          </button>
          {profileOpen && (
            <div className="db-profile-menu" role="menu">
              <div className="db-profile-menu-heading">
                <strong>{profileName}</strong>
                <span>{user?.email || branchLabel}</span>
              </div>
              <button type="button" role="menuitem" onClick={() => { setProfileOpen(false); onNavigate?.('settings') }}>
                <Settings size={16} aria-hidden="true" /> Account settings
              </button>
              <button type="button" role="menuitem" onClick={() => void handleLogout()}>
                <LogOut size={16} aria-hidden="true" /> Log out
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="db-mobile-page-heading">
        <div>
          <p className="db-eyebrow">{eyebrow}</p>
          <h1>{pageTitle}</h1>
        </div>
        <span className="db-batch-chip">{branchLabel}</span>
      </div>
    </header>
  )
}
