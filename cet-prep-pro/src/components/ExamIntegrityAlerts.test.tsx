// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExamIntegrityAlerts from './ExamIntegrityAlerts'
import { mockTestAssignmentsAPI } from '../lib/api'

vi.mock('../lib/api', () => ({
  mockTestAssignmentsAPI: {
    getFullscreenExitEvents: vi.fn(),
  },
}))

afterEach(cleanup)

beforeEach(() => {
  vi.clearAllMocks()
})

describe('ExamIntegrityAlerts', () => {
  it('shows multiple screenshot and exam-exit alerts on the dashboard', async () => {
    vi.mocked(mockTestAssignmentsAPI.getFullscreenExitEvents).mockResolvedValue({
      success: true,
      events: [
        {
          id: 'event-1',
          attemptId: 'attempt-1',
          assignmentId: 'assignment-1',
          studentId: 'student-1',
          studentName: 'Student One',
          examName: 'Physics mock test',
          reason: 'screenshot_detected',
          violationNumber: 1,
          outsideSeconds: 0,
          outsideExamSeconds: 0,
          examStatus: 'in_progress',
          autoSubmitted: false,
          occurredAt: '2026-12-25T10:00:00.000Z',
        },
        {
          id: 'event-2',
          attemptId: 'attempt-1',
          assignmentId: 'assignment-1',
          studentId: 'student-1',
          studentName: 'Student One',
          examName: 'Physics mock test',
          reason: 'app_background',
          violationNumber: 2,
          outsideSeconds: 5,
          outsideExamSeconds: 5,
          examStatus: 'in_progress',
          autoSubmitted: false,
          occurredAt: '2026-12-25T10:01:00.000Z',
        },
      ],
      nextCursor: new Date().toISOString(),
    })

    render(<ExamIntegrityAlerts />)

    expect(await screen.findByText('Screenshot detected · Violation 1')).toBeTruthy()
    expect(screen.getByText('Student left the exam app · Violation 2')).toBeTruthy()
  })

  it('shows the polling error instead of silently hiding unavailable alerts', async () => {
    vi.mocked(mockTestAssignmentsAPI.getFullscreenExitEvents).mockRejectedValue(new Error('API unavailable'))

    render(<ExamIntegrityAlerts />)

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('API unavailable')
    })
  })
})
