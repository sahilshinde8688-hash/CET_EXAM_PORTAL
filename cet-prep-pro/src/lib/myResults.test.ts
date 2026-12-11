import { describe, expect, it } from 'vitest'
import type { TestResult } from './api'
import { filterMyResults, getMyResultsSummary, getResultType } from './myResults'

const result = (overrides: Partial<TestResult> = {}): TestResult => ({
  _id: 'result-1',
  userId: 'student-1',
  testName: 'Practice · Physics',
  subject: 'Mock Test',
  score: 30,
  totalMarks: 40,
  percentile: 0,
  duration: 1200,
  attemptedAt: '2026-11-29T10:00:00.000Z',
  correct: 6,
  incorrect: 2,
  unanswered: 2,
  totalQuestions: 10,
  ...overrides,
})

describe('My Results helpers', () => {
  it('classifies saved mock, subject, and chapter practice attempts', () => {
    expect(getResultType(result({ testName: 'Practice · Physics' }))).toBe('subject')
    expect(getResultType(result({ testName: 'Practice · Physics · Mechanics' }))).toBe('chapter')
    expect(getResultType(result({
      testName: 'Physics Mock Test',
      subjectWiseScores: [{ subject: 'Physics', score: 20, maxScore: 30, percentage: 67 }],
    }))).toBe('subject')
    expect(getResultType(result({
      testName: 'MHT-CET Full Mock',
      subjectWiseScores: [
        { subject: 'Physics', score: 20, maxScore: 30, percentage: 67 },
        { subject: 'Chemistry', score: 18, maxScore: 30, percentage: 60 },
      ],
    }))).toBe('full-mock')
  })

  it('calculates normalized average score and weighted accuracy from stored results', () => {
    const summary = getMyResultsSummary([
      result({ score: 30, totalMarks: 40, correct: 6, incorrect: 2 }),
      result({ _id: 'result-2', score: 45, totalMarks: 60, correct: 9, incorrect: 3 }),
    ])

    expect(summary).toEqual({ testsAttempted: 2, averageScore: 75, averageAccuracy: 75 })
  })

  it('filters attempts by test type and examination name', () => {
    const history = [
      result(),
      result({ _id: 'result-2', testName: 'Practice · Physics · Mechanics' }),
      result({ _id: 'result-3', testName: 'MHT-CET Full Mock' }),
    ]

    expect(filterMyResults(history, 'chapter', 'mechanics')).toHaveLength(1)
    expect(filterMyResults(history, 'full-mock', '')).toHaveLength(1)
    expect(filterMyResults(history, 'all', 'physics')).toHaveLength(2)
  })
})
