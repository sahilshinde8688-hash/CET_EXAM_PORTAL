// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import IntegrityPortal from './IntegrityPortal'
import { integrityAPI, session } from '../lib/api'

vi.mock('../lib/api', () => ({
  integrityAPI: {
    listAssignments: vi.fn(),
    createAssignment: vi.fn(),
    addReference: vi.fn(),
    listReviewerScopes: vi.fn(),
    assignReviewerScope: vi.fn(),
    removeReviewerScope: vi.fn(),
    listSubmissions: vi.fn(),
    getSubmission: vi.fn(),
    submitText: vi.fn(),
    submitFile: vi.fn(),
    addReview: vi.fn(),
    requestReview: vi.fn(),
    respondToReviewRequest: vi.fn(),
  },
  session: { get: vi.fn() },
}))

const assignment = {
  id: 'assignment-1',
  title: 'Cellular respiration',
  courseLabel: 'Biology',
  instructions: 'Explain the process in your own words.',
  branch: 'Worli',
  batch: 2026,
  createdAt: '2026-12-01T10:00:00.000Z',
  referenceCount: 1,
}

const studentReport = {
  submission: {
    id: 'submission-1',
    assignmentId: assignment.id,
    assignmentTitle: assignment.title,
    courseLabel: assignment.courseLabel,
    branch: assignment.branch,
    batch: assignment.batch,
    sourceType: 'text' as const,
    content: 'My answer explains the process in detail.',
    submittedAt: '2026-12-10T10:00:00.000Z',
    expiresAt: '2027-03-10T10:00:00.000Z',
  },
  findings: [{
    id: 'finding-1',
    findingType: 'similarity' as const,
    methodVersion: 'word-shingle-v1',
    sourceKind: 'submission' as const,
    sourceLabel: 'Another response in this assignment',
    overlapPercent: 32,
    evidence: [{ submissionPassage: 'My matched passage.' }],
  }],
  reviews: [],
  reviewRequests: [],
  limitations: 'Text overlap is an indicator for human review, not proof.',
}

const studentSubmissionSummary = {
  id: 'submission-1',
  assignmentId: assignment.id,
  studentId: 'student-1',
  studentName: '',
  assignmentTitle: assignment.title,
  courseLabel: assignment.courseLabel,
  branch: assignment.branch,
  batch: assignment.batch,
  sourceType: 'text' as const,
  submittedAt: '2026-12-10T10:00:00.000Z',
  expiresAt: '2027-03-10T10:00:00.000Z',
  findingCount: 1,
  latestDecision: null,
  pendingReviewRequest: false,
}

const mount = () => render(
  <IntegrityPortal
    mobileNavOpen={false}
    onOpenMobileNav={vi.fn()}
  />,
)

afterEach(cleanup)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(session.get).mockReturnValue({ role: 'student', _id: 'student-1', id: 'student-1' } as never)
  vi.mocked(integrityAPI.listAssignments).mockResolvedValue([assignment])
  vi.mocked(integrityAPI.listSubmissions).mockResolvedValue([])
  vi.mocked(integrityAPI.listReviewerScopes).mockResolvedValue([])
})

describe('IntegrityPortal student flow', () => {
  it('explains limitations, accepts an answer, and displays only the student-visible evidence', async () => {
    vi.mocked(integrityAPI.submitText).mockResolvedValue(studentReport)
    vi.mocked(integrityAPI.listSubmissions)
      .mockResolvedValueOnce([])
      .mockResolvedValue([studentSubmissionSummary])
    mount()

    expect(await screen.findByText(/not evidence of AI authorship or misconduct/i)).toBeTruthy()
    const answer = await screen.findByRole('textbox', { name: /your descriptive answer/i })
    await userEvent.type(answer, 'My answer explains the process in detail.')
    await userEvent.click(screen.getByRole('button', { name: 'Submit answer' }))

    expect(integrityAPI.submitText).toHaveBeenCalledWith(assignment.id, 'My answer explains the process in detail.')
    expect(await screen.findByText('My matched passage.')).toBeTruthy()
    expect(screen.getByText(/Another response in this assignment/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('secret peer passage')
  })

  it('allows a student to request a teacher review of their own report', async () => {
    vi.mocked(integrityAPI.getSubmission).mockResolvedValue(studentReport)
    vi.mocked(integrityAPI.requestReview).mockResolvedValue({
      id: 'request-1',
      studentId: 'student-1',
      explanation: 'Please review my draft history.',
      status: 'pending',
      response: '',
      respondedBy: null,
      createdAt: '2026-12-10T10:00:00.000Z',
      respondedAt: null,
    })
    vi.mocked(integrityAPI.listSubmissions).mockResolvedValue([studentSubmissionSummary])
    mount()

    await screen.findByRole('button', { name: 'My submissions' })
    await userEvent.click(screen.getByRole('button', { name: 'My submissions' }))
    await userEvent.click(await screen.findByRole('button', { name: /cellular respiration/i }))
    await screen.findByText('My matched passage.')
    await userEvent.type(
      screen.getByRole('textbox', { name: /tell the teacher what context should be considered/i }),
      'Please review my draft history.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Request teacher review' }))

    await waitFor(() => expect(integrityAPI.requestReview).toHaveBeenCalledWith('submission-1', 'Please review my draft history.'))
    expect(await screen.findByText(/sent to an assigned teacher for human review/i)).toBeTruthy()
  })
})

describe('IntegrityPortal teacher flow', () => {
  it('records a human decision with rationale rather than applying an automatic penalty', async () => {
    vi.mocked(session.get).mockReturnValue({ role: 'teacher', _id: 'teacher-1', id: 'teacher-1' } as never)
    vi.mocked(integrityAPI.listSubmissions).mockResolvedValue([{
      id: 'submission-1',
      assignmentId: assignment.id,
      studentId: 'student-1',
      studentName: 'Student One',
      assignmentTitle: assignment.title,
      courseLabel: assignment.courseLabel,
      branch: assignment.branch,
      batch: assignment.batch,
      sourceType: 'text',
      submittedAt: '2026-12-10T10:00:00.000Z',
      expiresAt: '2027-03-10T10:00:00.000Z',
      findingCount: 1,
      latestDecision: null,
      pendingReviewRequest: false,
    }])
    vi.mocked(integrityAPI.listReviewerScopes).mockResolvedValue([{
      id: 'scope-1',
      reviewerId: 'teacher-1',
      reviewerName: 'Teacher',
      reviewerEmail: 'teacher@example.test',
      branch: 'Worli',
      batch: 2026,
      createdAt: '2026-12-01T10:00:00.000Z',
    }])
    vi.mocked(integrityAPI.getSubmission).mockResolvedValue({
      ...studentReport,
      submission: { ...studentReport.submission, studentId: 'student-1', studentName: 'Student One' },
      findings: [{
        ...studentReport.findings[0],
        evidence: [{
          submissionPassage: 'My matched passage.',
          sourcePassage: 'The other response passage.',
        }],
      }],
    })
    vi.mocked(integrityAPI.addReview).mockResolvedValue({
      id: 'review-1',
      reviewerId: 'teacher-1',
      decision: 'follow_up',
      rationale: 'Request draft history.',
      followUpStatus: 'additional_context_requested',
      reviewedAt: '2026-12-10T11:00:00.000Z',
    })
    mount()

    await userEvent.click(await screen.findByRole('button', { name: /student one/i }))
    await screen.findByText('The other response passage.')
    await userEvent.type(screen.getByRole('textbox', { name: /rationale and notes/i }), 'Request draft history.')
    await userEvent.click(screen.getByRole('button', { name: 'Save review' }))

    await waitFor(() => expect(integrityAPI.addReview).toHaveBeenCalledWith('submission-1', {
      decision: 'follow_up',
      rationale: 'Request draft history.',
      followUpStatus: 'additional_context_requested',
    }))
    expect(await screen.findByText(/no automatic penalty or disciplinary action was taken/i)).toBeTruthy()
  })
})
