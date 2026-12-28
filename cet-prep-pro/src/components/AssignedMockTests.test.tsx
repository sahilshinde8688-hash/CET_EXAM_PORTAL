// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AssignedMockTests from './AssignedMockTests'
import { mockTestAssignmentsAPI, type MockTestAssignment, type StartedMockTest } from '../lib/api'

vi.mock('../lib/api', () => ({
  mockTestAssignmentsAPI: {
    getStudentAssignments: vi.fn(),
    start: vi.fn(),
  },
}))

vi.mock('./TestInterface', () => ({
  default: () => <div>Exam interface</div>,
}))

const assignment: MockTestAssignment = {
  _id: 'assignment-1',
  mockTestId: 'test-1',
  mockTestName: 'Current Electricity',
  assignedTo: 'students',
  studentIds: ['student-1'],
  startDateTime: '2026-12-01T10:00:00.000Z',
  endDateTime: '2099-12-01T10:00:00.000Z',
  duration: 60,
  attemptLimit: 1,
  maxViolations: 3,
  visibility: 'available',
  timeZone: 'Asia/Kolkata',
  schedulingStatus: 'active',
  resultVisibility: 'immediate',
  randomizeQuestions: false,
  randomizeOptions: false,
  allowBackNavigation: true,
  allowResume: true,
  status: 'In Progress',
  attemptsRemaining: 0,
  activeAttemptId: 'attempt-1',
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => document.documentElement,
  })
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: vi.fn().mockResolvedValue(undefined),
  })
  vi.mocked(mockTestAssignmentsAPI.getStudentAssignments).mockResolvedValue({
    success: true,
    assignments: [assignment],
  })
  vi.mocked(mockTestAssignmentsAPI.start).mockResolvedValue({
    success: true,
    message: 'Resuming your attempt.',
    assignment,
    attempt: {
      _id: 'attempt-1',
      assignmentId: 'assignment-1',
      mockTestId: 'test-1',
      studentId: 'student-1',
      startedAt: '2026-12-01T10:00:00.000Z',
      status: 'in_progress',
      attemptNumber: 1,
      totalMarks: 52,
      answers: {},
      timeSpent: 0,
      questionIds: ['question-1'],
      optionOrders: { 'question-1': [0, 1] },
    },
    questions: [{
      _id: 'question-1',
      subject: 'Physics',
      topic: 'Current Electricity',
      text: 'Question',
      options: ['A', 'B'],
      marks: 2,
      negativeMarks: 0,
      difficulty: 'Easy',
      isActive: true,
    }],
    resumed: true,
  } satisfies StartedMockTest)
})

afterEach(() => {
  cleanup()
})

describe('AssignedMockTests resume behavior', () => {
  it('allows resuming an in-progress attempt when attemptsRemaining is zero', async () => {
    render(<AssignedMockTests embedded />)
    const resumeButton = await screen.findByRole('button', { name: /Resume Test/i })
    expect(resumeButton.hasAttribute('disabled')).toBe(false)

    await userEvent.click(resumeButton)

    await waitFor(() => expect(mockTestAssignmentsAPI.start).toHaveBeenCalledWith('assignment-1'))
    expect(await screen.findByText('Exam interface')).toBeTruthy()
  })

  it('allows another attempt after a submission when attempts remain', async () => {
    vi.mocked(mockTestAssignmentsAPI.getStudentAssignments).mockResolvedValue({
      success: true,
      assignments: [{
        ...assignment,
        status: 'Available',
        hasSubmittedAttempt: true,
        attemptsRemaining: 98,
      }],
    })

    render(<AssignedMockTests embedded />)

    const startButton = await screen.findByRole('button', { name: /View Instructions/i })
    expect(startButton.hasAttribute('disabled')).toBe(false)
    expect(screen.getByText('98 attempts left')).toBeTruthy()
  })
})
