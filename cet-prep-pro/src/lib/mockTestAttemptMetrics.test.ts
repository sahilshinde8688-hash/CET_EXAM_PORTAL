import { describe, expect, it } from 'vitest'
import type { MockTest, TestResult } from './api'
import { applyMockTestAttemptMetrics } from './mockTestAttemptMetrics'

const makeTest = (overrides: Partial<MockTest> = {}): MockTest => ({
  _id: 'test-1',
  title: 'SAHIL SHINDE',
  subject: 'Chemistry',
  questions: 50,
  duration: 60,
  difficulty: 'Medium',
  status: 'active',
  attempts: 0,
  avgScore: 0,
  createdBy: 'Admin',
  createdAt: '2026-12-15T00:00:00.000Z',
  ...overrides,
})

const makeResult = (overrides: Partial<TestResult> = {}): TestResult => ({
  _id: 'result-1',
  userId: 'student-1',
  testName: 'SAHIL SHINDE',
  subject: 'Mock Test',
  score: 1,
  totalMarks: 2,
  percentile: 50,
  duration: 60,
  attemptedAt: '2026-12-15T00:00:00.000Z',
  correct: 1,
  incorrect: 0,
  unanswered: 0,
  totalQuestions: 1,
  ...overrides,
})

describe('mock test attempt metrics', () => {
  it('clears attempt totals for drafts even when old results share the same title', () => {
    const draft = makeTest({ status: 'draft', attempts: 8, avgScore: 0.3 })
    const results = Array.from({ length: 8 }, (_, index) => makeResult({ _id: `result-${index}` }))

    expect(applyMockTestAttemptMetrics([draft], results)[0]).toMatchObject({
      attempts: 0,
      avgScore: 0,
    })
  })

  it('matches modern results by test ID and avoids ambiguous title-only matches', () => {
    const active = makeTest({ status: 'active' })
    const draft = makeTest({ _id: 'test-2', status: 'draft' })
    const results = [
      makeResult({ mockTestId: 'test-1', score: 1, totalMarks: 2 }),
      makeResult({ _id: 'legacy-result', score: 2, totalMarks: 2 }),
    ]

    const [activeMetrics, draftMetrics] = applyMockTestAttemptMetrics([active, draft], results)
    expect(activeMetrics).toMatchObject({ attempts: 1, avgScore: 50 })
    expect(draftMetrics).toMatchObject({ attempts: 0, avgScore: 0 })
  })
})
