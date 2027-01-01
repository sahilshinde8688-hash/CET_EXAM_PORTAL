import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  Settings,
  Bell,
  Trophy,
  X,
  type LucideIcon,
} from 'lucide-react'
import { authAPI, session } from '../lib/api'
import ThemeToggle from './ThemeToggle'
import '../dashboard.css'

export type Page = 'landing' | 'signin' | 'dashboard' | 'mocktests' | 'performance' | 'practice' | 'results' | 'weaknesses' | 'mistakes' | 'revision' | 'achievements' | 'analytics' | 'settings' | 'integrity' | 'notifications' | 'admin' | 'unauthorized' | 'notfound'
export type MockTestTab = 'Full Length' | 'Subject-wise' | 'Chapter-wise' | 'Previous Year'
export interface NavigationOptions {
  mockTestsTab?: MockTestTab
  focusCustomPractice?: boolean
}
export interface MobileNavigationProps {
  mobileNavOpen: boolean
  onOpenMobileNav: () => void
}

interface SidebarProps {
  activePage: Page
  onNavigate?: (page: Page, options?: NavigationOptions) => void
  mobileOpen: boolean
  onCloseMobile: () => void
}

type AnimatedPage = Exclude<Page, 'landing' | 'signin' | 'admin' | 'unauthorized' | 'notfound'>
type NavItem = { icon: LucideIcon; label: string; page: Page }

const NAV_ITEMS: NavItem[] = [
  { icon: LayoutDashboard, label: 'Dashboard', page: 'dashboard' },
  { icon: ClipboardList, label: 'Mock Tests', page: 'mocktests' },
  { icon: BarChart3, label: 'Performance', page: 'performance' },
  { icon: Trophy, label: 'Results & History', page: 'results' },
  { icon: Bell, label: 'Notifications', page: 'notifications' },
]

const BOTTOM_NAV_ITEMS: Array<NavItem & { page: AnimatedPage }> = [
  { icon: LayoutDashboard, label: 'Home', page: 'dashboard' },
  { icon: ClipboardList, label: 'Tests', page: 'mocktests' },
  { icon: BookOpen, label: 'Practice', page: 'practice' },
  { icon: Trophy, label: 'Results', page: 'results' },
  { icon: Settings, label: 'Profile', page: 'settings' },
]

interface NavItemListProps {
  items: NavItem[]
  activePage: Page
  onSelect: (page: Page) => void
}

function NavItemList({ items, activePage, onSelect }: NavItemListProps) {
  return items.map(({ icon: Icon, label, page }) => {
    const isActive = page === activePage
    return (
      <button
        key={page}
        type="button"
        className={`db-nav-item${isActive ? ' db-nav-item--active' : ''}`}
        onClick={() => onSelect(page)}
        aria-current={isActive ? 'page' : undefined}
      >
        <Icon size={18} aria-hidden="true" />
        <span>{label}</span>
      </button>
    )
  })
}

function SettingsNavButton({ activePage, onSelect }: { activePage: Page; onSelect: () => void }) {
  const isActive = activePage === 'settings'
  return (
    <button
      type="button"
      className={`db-nav-item${isActive ? ' db-nav-item--active' : ''}`}
      onClick={onSelect}
      aria-current={isActive ? 'page' : undefined}
    >
      <Settings size={18} aria-hidden="true" />
      <span>Settings</span>
    </button>
  )
}

export default function Sidebar({
  activePage,
  onNavigate,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [logoutError, setLogoutError] = useState('')
  const [loggingOut, setLoggingOut] = useState(false)
  const drawerRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const closeDrawer = useCallback(() => {
    onCloseMobile()
  }, [onCloseMobile])

  useEffect(() => {
    if (!mobileOpen) return

    const drawer = drawerRef.current
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    const previousBodyOverflow = document.body.style.overflow
    const getFocusableElements = () => drawer?.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ) ?? []

    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        closeDrawer()
        return
      }
      if (event.key !== 'Tab') return

      const focusableElements = getFocusableElements()
      const first = focusableElements[0]
      const last = focusableElements[focusableElements.length - 1]
      if (drawer && !drawer.contains(document.activeElement)) {
        event.preventDefault()
        const target = event.shiftKey ? last : first
        target?.focus()
        return
      }
      if (!first || !last) {
        event.preventDefault()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousBodyOverflow
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [mobileOpen, closeDrawer])

  const handleNavClick = (page: Page, options?: NavigationOptions) => {
    closeDrawer()
    if (options) onNavigate?.(page, options)
    else onNavigate?.(page)
  }

  const handleLogout = async () => {
    if (loggingOut) return
    setLoggingOut(true)
    setLogoutError('')
    window.dispatchEvent(new CustomEvent('app:loading', { detail: true }))
    try {
      await authAPI.logout()
      session.clear()
      closeDrawer()
      onNavigate?.('signin')
    } catch (error) {
      console.error('Logout request failed; the local session remains active.', error)
      setLogoutError('Could not securely sign out. Check your connection and try again.')
    } finally {
      window.dispatchEvent(new CustomEvent('app:loading', { detail: false }))
      setLoggingOut(false)
    }
  }

  const logoutFeedback = logoutError && (
    <p className="db-logout-error" role="alert">{logoutError}</p>
  )

  return (
    <>
      <aside className="db-sidebar">
        <a
          className="db-sidebar-brand"
          href="/"
          aria-label="CET Nova home"
          onClick={event => {
            event.preventDefault()
            handleNavClick('landing')
          }}
        >
          <div className="db-sidebar-logo">
            <img src="/logo.png" alt="CET NOVA" />
          </div>
          <span className="db-sidebar-title">CET NOVA</span>
        </a>

        <nav className="db-sidebar-nav" aria-label="Main navigation">
          <NavItemList
            items={NAV_ITEMS}
            activePage={activePage}
            onSelect={page => onNavigate?.(page)}
          />
        </nav>

        <div className="db-sidebar-bottom">
          {logoutFeedback}
          <SettingsNavButton activePage={activePage} onSelect={() => handleNavClick('settings')} />
          <button
            type="button"
            className="db-nav-item db-logout"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            aria-busy={loggingOut}
          >
            <LogOut size={17} aria-hidden="true" />
            <span>{loggingOut ? 'Signing out…' : 'Logout'}</span>
          </button>
        </div>
      </aside>

      {mobileOpen && (
        <div
          className="db-mobile-overlay"
          onClick={closeDrawer}
          role="presentation"
        >
          <div
            ref={drawerRef}
            id="student-navigation-drawer"
            className="db-mobile-nav"
            onClick={event => event.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Student navigation menu"
          >
            <div className="db-mobile-drawer-header">
              <a
                className="db-sidebar-brand"
                href="/"
                aria-label="CET Nova home"
                onClick={event => {
                  event.preventDefault()
                  handleNavClick('landing')
                }}
              >
                <div className="db-sidebar-logo">
                  <img src="/logo.png" alt="CET NOVA" />
                </div>
                <span className="db-sidebar-title">CET NOVA</span>
              </a>
              <button
                ref={closeButtonRef}
                type="button"
                className="db-drawer-close-btn"
                onClick={closeDrawer}
                aria-label="Close navigation menu"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <nav className="db-mobile-drawer-items" aria-label="Mobile navigation">
              <NavItemList
                items={NAV_ITEMS}
                activePage={activePage}
                onSelect={page => handleNavClick(page)}
              />
            </nav>

            <div className="db-mobile-drawer-footer">
              {logoutFeedback}
              <div className="db-drawer-theme-control">
                <span>Appearance</span>
                <ThemeToggle className="db-drawer-theme-toggle" />
              </div>
              <SettingsNavButton activePage={activePage} onSelect={() => handleNavClick('settings')} />
              <button
                type="button"
                className="db-nav-item db-logout"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                aria-busy={loggingOut}
              >
                <LogOut size={17} aria-hidden="true" />
                <span>{loggingOut ? 'Signing out…' : 'Logout'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <nav className="db-mobile-nav-bar" aria-label="Quick navigation">
        {BOTTOM_NAV_ITEMS.map(({ icon: Icon, label, page }) => {
          const isActive = activePage === page
          return (
            <button
              key={page}
              type="button"
              className={`db-mobile-nav-item${isActive ? ' db-mobile-nav-item--active' : ''}`}
              onClick={() => handleNavClick(page)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={label}
            >
              <Icon size={19} aria-hidden="true" />
              <span className="db-mobile-nav-label">{label}</span>
              {isActive && <span className="db-mobile-nav-dot" />}
            </button>
          )
        })}
      </nav>
    </>
  )
}
