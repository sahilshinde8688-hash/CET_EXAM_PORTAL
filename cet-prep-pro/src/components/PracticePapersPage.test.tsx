// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PracticePapersPage from './PracticePapersPage'

afterEach(cleanup)

describe('Practice & Papers hub', () => {
  it('opens the selected existing mock-test category', async () => {
    const onNavigate = vi.fn()
    render(<PracticePapersPage onNavigate={onNavigate} mobileNavOpen={false} onOpenMobileNav={vi.fn()} />)

    await userEvent.setup().click(screen.getByRole('button', { name: /browse previous-year papers/i }))

    expect(onNavigate).toHaveBeenCalledWith('mocktests', { mockTestsTab: 'Previous Year' })
  })

  it('opens the custom practice builder directly', async () => {
    const onNavigate = vi.fn()
    render(<PracticePapersPage onNavigate={onNavigate} mobileNavOpen={false} onOpenMobileNav={vi.fn()} />)

    await userEvent.setup().click(screen.getByRole('button', { name: /create a practice test/i }))

    expect(onNavigate).toHaveBeenCalledWith('mocktests', {
      mockTestsTab: 'Chapter-wise',
      focusCustomPractice: true,
    })
  })

  it('exposes the mobile drawer control state', async () => {
    const onOpenMobileNav = vi.fn()
    render(
      <PracticePapersPage
        onNavigate={vi.fn()}
        mobileNavOpen={false}
        onOpenMobileNav={onOpenMobileNav}
      />,
    )

    const menuButton = screen.getByRole('button', { name: 'Open navigation menu' })
    expect(menuButton.getAttribute('aria-expanded')).toBe('false')
    await userEvent.setup().click(menuButton)
    expect(onOpenMobileNav).toHaveBeenCalledOnce()
  })
})
