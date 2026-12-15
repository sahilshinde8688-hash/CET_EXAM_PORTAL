// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { questionsAPI, testsAPI, usersAPI, type Question, type TestResult } from '../lib/api'
import TestInterface from './TestInterface'

vi.mock('../lib/api', () => ({
  questionsAPI: { getAll: vi.fn() },
  testsAPI: { submitResult: vi.fn(), getReview: vi.fn() },
  usersAPI: { me: vi.fn() },
  mockTestsAPI: { getById: vi.fn() },
  session: { get: vi.fn() },
}))

vi.mock('../lib/useFullscreenGuard', () => ({
  useFullscreenGuard: () => ({
    warningType: null,
    fullscreenSupported: true,
    timerPaused: false,
    requestFullscreen: vi.fn(),
    dismissFocusWarning: vi.fn(),
  }),
}))

vi.mock('./ExamSuccessPage', () => ({
  default: ({ onViewDashboard }: { onViewDashboard: () => void }) => (
    <button type="button" onClick={onViewDashboard}>View Results</button>
  ),
}))

vi.mock('./ExamResultDashboard', () => ({
  default: ({ analyticsGrid }: { analyticsGrid?: ReactNode }) => <main>{analyticsGrid}</main>,
}))

vi.mock('./RichQuestionContent', () => ({
  default: ({ content }: { content: string }) => <span>{content}</span>,
}))

vi.mock('./FormattedSolution', () => ({
  default: ({ content }: { content: string }) => <span>{content}</span>,
}))

vi.mock('./FullscreenWarningModal', () => ({ default: () => null }))
vi.mock('./SubmissionAnimation', () => ({
  default: ({ message }: { message?: string }) => <div role="status">{message}</div>,
}))

const question: Question = {
  _id: 'question-1',
  subject: 'Mathematics',
  topic: 'Algebra',
  text: 'Choose an integer',
  options: ['First choice', 'Second choice'],
  correctIndex: 0,
  marks: 2,
  negativeMarks: 0,
  difficulty: 'Easy',
  isActive: true,
}

const submittedResult: TestResult = {
  _id: 'result-1',
  userId: 'student-1',
  testName: 'MHT-CET Mock Test',
  subject: 'Mock Test',
  score: 0,
  totalMarks: 2,
  percentile: 0,
  duration: 1,
  attemptedAt: '2026-12-15T00:00:00.000Z',
  answers: { 'question-1': 1 },
  questionIds: ['question-1'],
  correct: 0,
  incorrect: 1,
  unanswered: 0,
  totalQuestions: 1,
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.clearAllMocks()
  vi.mocked(questionsAPI.getAll).mockResolvedValue([question])
  vi.mocked(usersAPI.me).mockResolvedValue({
    _id: 'student-1',
    id: 'student-1',
    name: 'Test Student',
    email: 'student@example.test',
    role: 'student',
  })
  vi.mocked(testsAPI.submitResult).mockResolvedValue(submittedResult)
  vi.mocked(testsAPI.getReview).mockResolvedValue({
    result: submittedResult,
    questions: [question],
  })
})

afterEach(cleanup)

describe('submitted exam review', () => {
  it('keeps answers read-only after viewing results and opening a question', async () => {
    const user = userEvent.setup()
    const { container } = render(<TestInterface onClose={vi.fn()} />)
    const reviewResponse = { result: submittedResult, questions: [question] }
    let resolveSubmission!: (result: TestResult) => void
    let resolveReview!: (response: typeof reviewResponse) => void
    vi.mocked(testsAPI.submitResult).mockImplementation(
      () => new Promise(resolve => { resolveSubmission = resolve }),
    )
    vi.mocked(testsAPI.getReview).mockImplementation(
      () => new Promise(resolve => { resolveReview = resolve }),
    )

    await screen.findByText('Choose an integer')
    const liveOptions = container.querySelectorAll<HTMLButtonElement>('.test-option')
    await user.click(liveOptions[1])
    await user.click(container.querySelector<HTMLButtonElement>('.test-action-btn--submit')!)

    const submitDialog = screen.getByRole('dialog')
    await user.click(within(submitDialog).getByRole('button', { name: 'Submit Test' }))
    expect((await screen.findByRole('status')).textContent).toContain('Submitting your answers...')
    expect(screen.queryByText('Review Mode')).toBeNull()
    await waitFor(() => expect(testsAPI.submitResult).toHaveBeenCalledOnce())
    await act(async () => resolveSubmission(submittedResult))
    await waitFor(() => expect(testsAPI.getReview).toHaveBeenCalledOnce())

    await user.click(await screen.findByRole('button', { name: 'View Results' }, { timeout: 3000 }))
    expect(screen.getByRole('status').textContent).toContain('Loading question review...')
    await act(async () => resolveReview(reviewResponse))
    await waitFor(() => expect(container.querySelector('.test-q-box')).toBeTruthy())
    await user.click(container.querySelector<HTMLButtonElement>('.test-q-box')!)

    const reviewOptions = container.querySelectorAll<HTMLButtonElement>('.test-option')
    expect(reviewOptions.length).toBe(2)
    expect(Array.from(reviewOptions).every(option => option.disabled)).toBe(true)
    expect(container.querySelector('.test-nav-btn--mark')).toBeNull()
    expect(container.querySelector('.test-action-btn--submit')).toBeNull()

    await user.click(reviewOptions[0])
    expect(screen.getByText('Option B')).toBeTruthy()
    expect(testsAPI.submitResult).toHaveBeenCalledOnce()
  }, 10_000)
})
