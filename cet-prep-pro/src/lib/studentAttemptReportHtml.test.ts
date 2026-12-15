import { describe, expect, it } from 'vitest'
import type { AuthUser, Question, TestResult } from './api'
import { createStudentAttemptReportHtml } from './studentAttemptReportHtml'

const result: TestResult = {
  _id: 'result-123',
  userId: 'student-123',
  testName: 'Full Mock Test',
  subject: 'MHT-CET',
  score: 2,
  totalMarks: 4,
  percentile: 72.5,
  duration: 125,
  attemptedAt: '2026-11-29T10:00:00.000Z',
  correct: 1,
  incorrect: 1,
  unanswered: 0,
  totalQuestions: 2,
  answers: { 'question-1': 0, 'question-2': 1 },
  subjectWiseScores: [{ subject: 'Physics', score: 2, maxScore: 4, percentage: 50 }],
}

const student: AuthUser = {
  _id: 'student-123',
  email: 'student@example.test',
  name: 'Sahil Shinde',
  role: 'student',
  mhcetId: 'CET-123',
  examType: 'PCM',
  phone: '+91 9876543210',
}

const questions: Question[] = [
  {
    _id: 'question-1',
    subject: 'Physics',
    topic: 'Motion',
    text: 'Question one',
    options: ['A', 'B'],
    correctIndex: 0,
    marks: 2,
    negativeMarks: 0,
    difficulty: 'Easy',
    isActive: true,
  },
  {
    _id: 'question-2',
    subject: 'Physics',
    topic: 'Motion',
    text: 'Question two',
    options: ['A', 'B'],
    correctIndex: 0,
    marks: 2,
    negativeMarks: 0,
    difficulty: 'Medium',
    isActive: true,
  },
]

describe('student examination report HTML', () => {
  it('matches the bordered scorecard reference and includes actual performance data safely escaped', () => {
    const html = createStudentAttemptReportHtml(
      result,
      student,
      questions,
      new Date('2026-11-30T12:00:00.000Z'),
      'data:image/png;base64,AA==',
    )

    expect(html).toContain('<!doctype html>')
    expect(html).toContain('viewport-fit=cover')
    expect(html).toContain('CET NOVA')
    expect(html).toContain('CET Nova Academy')
    expect(html).toContain('CET-123')
    expect(html).toContain('student@example.test')
    expect(html).toContain('+91 9876543210')
    expect(html).toContain('class="profile-avatar" role="img" aria-label="Profile initials SS">SS</div>')
    expect(html).toContain('CET NOVA - Full Mock Test Score Card')
    expect(html).toContain('>Print Report</button>')
    expect(html).toContain('onclick="window.print()"')
    expect(html).toContain('.screen-controls { display: none !important; }')
    expect(html).toContain('72.50')
    expect(html).toMatch(/<td>Physics<\/td>\s*<td class="right">2 \/ 2<\/td>\s*<td class="right">1<\/td>\s*<td class="right">2 \/ 4<\/td>\s*<td class="right">50\.0%<\/td>/)
    expect(html).toContain('not an official MHT-CET score card')
    expect(html).toContain('<img class="watermark"')
    expect(html).toContain('Time Taken')
    expect(html).not.toContain('Signature')
    expect(html).not.toContain('QR code')
    const unsafeHtml = createStudentAttemptReportHtml(
      { ...result, testName: '<img src=x onerror=alert(1)>' },
      student,
      questions,
      new Date('2026-11-30T12:00:00.000Z'),
    )
    expect(unsafeHtml).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(unsafeHtml).not.toContain('<img src=x onerror=alert(1)>')
  })

  it('renders a blank line for unavailable profile details and omits unavailable percentile', () => {
    const sparseStudent = { ...student, email: '', phone: '', mhcetId: '' }
    const html = createStudentAttemptReportHtml(
      { ...result, percentile: 0 },
      sparseStudent,
      questions,
      new Date('2026-11-30T12:00:00.000Z'),
    )

    expect(html).toContain('class="missing-line"')
    expect(html).not.toContain('CET Nova Mock Percentile')
  })

  it('requires verified questions before generating the report', () => {
    expect(() => createStudentAttemptReportHtml(result, student, [])).toThrow(
      'No questions are available for this test result.',
    )
  })
})
