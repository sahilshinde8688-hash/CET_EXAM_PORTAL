import { describe, expect, it } from 'vitest'
import type { AuthUser, TestResult } from './api'
import { createStudentAttemptReportPdf } from './studentAttemptReportPdf'

const reportResult: TestResult = {
  _id: 'result-1',
  userId: 'student-1',
  testName: 'Practice · Physics · Mechanics',
  subject: 'Mock Test',
  score: 18,
  totalMarks: 24,
  percentile: 0,
  duration: 900,
  attemptedAt: '2026-11-29T10:00:00.000Z',
  correct: 7,
  incorrect: 2,
  unanswered: 3,
  totalQuestions: 12,
  subjectWiseScores: [{ subject: 'Physics', score: 18, maxScore: 24, percentage: 75 }],
}

const student: AuthUser = {
  _id: 'student-1',
  email: 'student@example.test',
  name: 'Student Report Check',
  role: 'student',
  mhcetId: 'CET-123',
}

describe('student examination report PDF', () => {
  it('generates a non-empty PDF from saved student, score, duration, and subject data', () => {
    const report = createStudentAttemptReportPdf(reportResult, student)

    expect(report.getNumberOfPages()).toBeGreaterThan(0)
    expect(report.output('arraybuffer').byteLength).toBeGreaterThan(0)
  })
})
