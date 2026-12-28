// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ExamIntegrityAlerts from './ExamIntegrityAlerts'
import { mockTestAssignmentsAPI } from '../lib/api'

vi.mock('../lib/api', () => ({
  mockTestAssignmentsAPI: {
    getFullscreenExitEvents: vi.fn(),
  },
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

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

  it('marks copy attempts as red alerts without presenting them as violations', async () => {
    vi.mocked(mockTestAssignmentsAPI.getFullscreenExitEvents).mockResolvedValue({
      success: true,
      events: [{
        id: 'copy-event',
        attemptId: 'attempt-1',
        assignmentId: 'assignment-1',
        studentId: 'student-1',
        studentName: 'Student One',
        examName: 'Physics mock test',
        reason: 'copy_detected',
        violationNumber: null,
        outsideSeconds: 0,
        outsideExamSeconds: 0,
        examStatus: 'in_progress',
        autoSubmitted: false,
        occurredAt: '2026-12-25T10:00:00.000Z',
      }],
      nextCursor: new Date().toISOString(),
    })

    render(<ExamIntegrityAlerts />)

    expect(await screen.findByText('Student is trying to copy exam content')).toBeTruthy()
    expect(screen.getByText('Student One').className).toContain('eia-student-name')
    expect(screen.getByText('Copy attempt').className).toContain('eia-copy-badge')
    expect(screen.getByText('Student is trying to copy exam content').closest('li')?.className).toContain('eia-alert--copy')
    expect(screen.queryByText(/Violation/)).toBeNull()
  })

  it('plays an enabled sound and animates newly arriving alerts', async () => {
    vi.useFakeTimers()
    const oscillator = {
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }
    const gain = {
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }
    const audioContext = {
      state: 'running',
      currentTime: 0,
      destination: {},
      createOscillator: vi.fn(() => oscillator),
      createGain: vi.fn(() => gain),
      resume: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    }
    vi.stubGlobal('AudioContext', vi.fn(function () { return audioContext }))
    vi.mocked(mockTestAssignmentsAPI.getFullscreenExitEvents)
      .mockResolvedValueOnce({
        success: true,
        events: [],
        nextCursor: new Date().toISOString(),
      })
      .mockResolvedValueOnce({
        success: true,
        events: [{
          id: 'new-event',
          attemptId: 'attempt-1',
          assignmentId: 'assignment-1',
          studentId: 'student-1',
          studentName: 'Student Two',
          examName: 'Chemistry mock test',
          reason: 'copy_detected',
          violationNumber: null,
          outsideSeconds: 0,
          outsideExamSeconds: 0,
          examStatus: 'in_progress',
          autoSubmitted: false,
          occurredAt: new Date().toISOString(),
        }],
        nextCursor: new Date(Date.now() + 1_000).toISOString(),
      })

    render(<ExamIntegrityAlerts />)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enable alert sound' }))
      await Promise.resolve()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })

    const alertText = screen.getByText('Student is trying to copy exam content')
    expect(alertText.closest('li')?.className).toContain('eia-alert--entering')
    expect(audioContext.createOscillator).toHaveBeenCalledOnce()
    expect(oscillator.start).toHaveBeenCalledOnce()
  })

  it('shows the polling error instead of silently hiding unavailable alerts', async () => {
    vi.mocked(mockTestAssignmentsAPI.getFullscreenExitEvents).mockRejectedValue(new Error('API unavailable'))

    render(<ExamIntegrityAlerts />)

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('API unavailable')
    })
  })
})
