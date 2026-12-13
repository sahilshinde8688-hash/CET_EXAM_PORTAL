import { describe, expect, it } from 'vitest'
import type { TestResult } from './api'
import { getAchievementBadges } from './achievementBadges'

const makeResult = (index: number, score: number, totalMarks = 100): TestResult => ({
  _id: `result-${index}`,
  userId: 'student-1',
  mockTestId: `mock-${index}`,
  testName: `Test ${index}`,
  subject: 'PCM',
  score,
  totalMarks,
  percentile: score,
  duration: 1800,
  attemptedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  correct: 20,
  incorrect: 0,
  unanswered: 0,
  totalQuestions: 20,
})

describe('achievement badges', () => {
  it('creates all 25 badges and keeps leaderboard achievements pending without rank data', () => {
    const badges = getAchievementBadges([makeResult(1, 100)])

    expect(badges).toHaveLength(25)
    expect(badges.find(badge => badge.id === 'first-attempt')?.earned).toBe(true)
    expect(badges.find(badge => badge.id === 'perfect-score')?.earned).toBe(true)
    expect(badges.find(badge => badge.id === 'topper')).toMatchObject({
      earned: false,
      requiresLeaderboard: true,
    })
    expect(badges.find(badge => badge.id === 'final-boss')).toMatchObject({
      earned: false,
      pendingReason: 'batch-history',
    })
    expect(badges.find(badge => badge.id === 'legend')?.earned).toBe(false)

    const manyTests = Array.from({ length: 25 }, (_, index) => makeResult(index, 80))
    expect(getAchievementBadges(manyTests).find(badge => badge.id === 'final-boss')?.earned).toBe(false)
  })

  it('unlocks score and question milestones from completed test history', () => {
    const results = Array.from({ length: 5 }, (_, index) => makeResult(index, 90))
    const badges = getAchievementBadges(results)
    const earnedIds = badges.filter(badge => badge.earned).map(badge => badge.id)

    expect(earnedIds).toEqual(expect.arrayContaining([
      'first-attempt',
      'regular-student',
      'on-fire',
      'smart-learner',
      'diamond-learner',
      '100-club',
    ]))
  })

  it('awards growth and speed badges only when later tests show measurable improvement', () => {
    const results = [
      makeResult(1, 50),
      { ...makeResult(2, 70), duration: 1200 },
      { ...makeResult(3, 80), duration: 900 },
    ]
    const badges = getAchievementBadges(results)

    expect(badges.find(badge => badge.id === 'growth-mindset')?.earned).toBe(true)
    expect(badges.find(badge => badge.id === 'quick-learner')?.earned).toBe(true)
    expect(badges.find(badge => badge.id === 'speedster')?.earned).toBe(true)
  })
})
