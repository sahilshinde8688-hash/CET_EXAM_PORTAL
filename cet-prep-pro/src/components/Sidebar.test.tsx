// @vitest-environment jsdom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Sidebar from './Sidebar'
import { authAPI, session } from '../lib/api'

vi.mock('../lib/api', () => ({
  authAPI: { logout: vi.fn() },
  session: { get: vi.fn(() => ({ role: 'student' })), clear: vi.fn() },
}))

afterEach(cleanup)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Sidebar navigation', () => {
  it('shows four main destinations and places Settings above Logout', async () => {
    const onNavigate = vi.fn()
    render(
      <Sidebar
        activePage="performance"
        onNavigate={onNavigate}
        mobileOpen={false}
        onCloseMobile={vi.fn()}
      />,
    )

    const navigation = within(screen.getByRole('navigation', { name: 'Main navigation' }))
    expect(navigation.getAllByRole('button').map(button => button.textContent)).toEqual([
      'Dashboard',
      'Mock Tests',
      'Performance',
      'Results & History',
      'Notifications',
    ])

    const analysisButton = navigation.getByRole('button', { name: 'Performance' })
    expect(analysisButton.getAttribute('aria-current')).toBe('page')
    await userEvent.setup().click(analysisButton)
    expect(onNavigate).toHaveBeenCalledWith('performance')

    const sidebar = within(screen.getByRole('complementary'))
    const footerButtons = sidebar.getAllByRole('button').slice(-2)
    expect(footerButtons.map(button => button.textContent)).toEqual(['Settings', 'Logout'])
    await userEvent.setup().click(footerButtons[0])
    expect(onNavigate).toHaveBeenLastCalledWith('settings')
  })

  it('closes the mobile drawer on Escape and restores focus', async () => {
    const onNavigate = vi.fn()
    function DrawerHarness() {
      const [open, setOpen] = useState(true)
      return (
        <>
          <button type="button" autoFocus>Open menu</button>
          <Sidebar
            activePage="dashboard"
            onNavigate={onNavigate}
            mobileOpen={open}
            onCloseMobile={() => setOpen(false)}
          />
        </>
      )
    }

    render(<DrawerHarness />)
    const closeButton = screen.getByRole('button', { name: 'Close navigation menu' })
    await waitFor(() => expect(document.activeElement).toBe(closeButton))
    await userEvent.setup().keyboard('{Escape}')

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open menu' }))
  })

  it('keeps keyboard focus inside the mobile drawer', async () => {
    const user = userEvent.setup()
    render(
      <>
        <button type="button">Outside control</button>
        <Sidebar
          activePage="dashboard"
          mobileOpen
          onCloseMobile={vi.fn()}
        />
      </>,
    )

    const dialog = screen.getByRole('dialog')
    const drawerLinks = within(dialog).getAllByRole('link')
    const drawerButtons = within(dialog).getAllByRole('button')
    drawerButtons[drawerButtons.length - 1].focus()
    await user.tab()
    expect(document.activeElement).toBe(drawerLinks[0])

    screen.getByRole('button', { name: 'Outside control' }).focus()
    await user.tab()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('keeps the session and reports an error when server logout fails', async () => {
    vi.mocked(authAPI.logout).mockRejectedValueOnce(new Error('offline'))
    const onNavigate = vi.fn()
    render(
      <Sidebar
        activePage="dashboard"
        onNavigate={onNavigate}
        mobileOpen={false}
        onCloseMobile={vi.fn()}
      />,
    )

    await userEvent.setup().click(screen.getByRole('button', { name: 'Logout' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Could not securely sign out')
    expect(session.clear).not.toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()
  })

  it('closes the drawer when a navigation item is selected', () => {
    const onCloseMobile = vi.fn()
    const onNavigate = vi.fn()
    render(
      <Sidebar
        activePage="dashboard"
        onNavigate={onNavigate}
        mobileOpen
        onCloseMobile={onCloseMobile}
      />,
    )

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mock Tests' }))

    expect(onCloseMobile).toHaveBeenCalledOnce()
    expect(onNavigate).toHaveBeenCalledWith('mocktests')
  })
})
