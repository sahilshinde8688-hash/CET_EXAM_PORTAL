import type { TestResult } from './api'

export interface AchievementBadge {
  id: string
  title: string
  detail: string
  earned: boolean
  requiresLeaderboard?: boolean
  pendingReason?: 'batch-history' | 'other-badges'
}

export const getQuestionCount = (result: TestResult) => {
  const correct = typeof result.correct === 'number' && Number.isFinite(result.correct) ? result.correct : null
  const incorrect = typeof result.incorrect === 'number' && Number.isFinite(result.incorrect) ? result.incorrect : null
  if (correct !== null && incorrect !== null) return Math.max(0, correct + incorrect)

  const total = typeof result.totalQuestions === 'number' && Number.isFinite(result.totalQuestions)
    ? result.totalQuestions
    : result.questionIds?.length ?? Object.keys(result.answers || {}).length
  const unanswered = typeof result.unanswered === 'number' && Number.isFinite(result.unanswered) ? result.unanswered : 0
  return Math.max(0, total - unanswered)
}

export const getAchievementBadges = (results: TestResult[]): AchievementBadge[] => {
  const scoredResults = results
    .filter(result => Number.isFinite(result.score) && Number.isFinite(result.totalMarks) && result.totalMarks > 0)
    .map(result => ({
      result,
      percentage: Math.max(0, Math.min(100, result.score / result.totalMarks * 100)),
    }))
  const chronologicalScores = [...scoredResults].sort((a, b) =>
    new Date(a.result.attemptedAt).getTime() - new Date(b.result.attemptedAt).getTime(),
  )
  const firstScore = chronologicalScores[0]?.percentage ?? null
  const improvedScoreBy20Percent = firstScore !== null && firstScore > 0
    && chronologicalScores.slice(1).some(result => result.percentage >= firstScore * 1.2)

  const timedResults = results
    .map(result => {
      const questionCount = getQuestionCount(result)
      return {
        result,
        secondsPerQuestion: questionCount > 0 && Number.isFinite(result.duration) && result.duration > 0
          ? result.duration / questionCount
          : null,
      }
    })
    .filter((result): result is typeof result & { secondsPerQuestion: number } => result.secondsPerQuestion !== null)
  const averageSecondsPerQuestion = timedResults.length
    ? timedResults.reduce((total, result) => total + result.secondsPerQuestion, 0) / timedResults.length
    : null
  const fastestRecord = averageSecondsPerQuestion !== null && timedResults.length >= 3
    && Math.min(...timedResults.map(result => result.secondsPerQuestion)) <= averageSecondsPerQuestion * 0.75
  const chronologicalTimes = [...timedResults].sort((a, b) =>
    new Date(a.result.attemptedAt).getTime() - new Date(b.result.attemptedAt).getTime(),
  )
  const learnedToSolveFaster = chronologicalTimes.length >= 2
    && chronologicalTimes[0].secondsPerQuestion > 0
    && chronologicalTimes[chronologicalTimes.length - 1].secondsPerQuestion
      <= chronologicalTimes[0].secondsPerQuestion * 0.8
  const hasScoreAtLeast = (percentage: number) => scoredResults.filter(result => result.percentage >= percentage).length
  const rankedBadges = (id: string, title: string, detail: string): AchievementBadge => ({
    id,
    title,
    detail,
    earned: false,
    requiresLeaderboard: true,
  })

  const badges: AchievementBadge[] = [
    { id: 'first-attempt', title: 'First Attempt', detail: 'You took your first test!', earned: results.length >= 1 },
    rankedBadges('topper', 'Topper', 'Rank 1 in a batch!'),
    { id: 'perfect-score', title: 'Perfect Score', detail: 'Scored 100%!', earned: hasScoreAtLeast(100) > 0 },
    rankedBadges('consistent-performer', 'Consistent Performer', 'Top 3 in 5 tests!'),
    rankedBadges('champion', 'Champion', 'Ranked in the top 5%!'),
    { id: 'regular-student', title: 'Regular Student', detail: 'Attempted 5+ tests!', earned: results.length >= 5 },
    { id: 'on-fire', title: 'On Fire', detail: 'Achieved 90%+ in any test!', earned: hasScoreAtLeast(90) > 0 },
    { id: 'smart-learner', title: 'Smart Learner', detail: 'Scored 80%+ in multiple tests!', earned: hasScoreAtLeast(80) >= 2 },
    { id: 'speedster', title: 'Speedster', detail: 'Completed a test in record time!', earned: fastestRecord },
    { id: 'dedicated-learner', title: 'Dedicated Learner', detail: 'Attempted 10+ tests!', earned: results.length >= 10 },
    rankedBadges('star-performer', 'Star Performer', 'Ranked in the top 10 in a test!'),
    rankedBadges('batch-leader', 'Batch Leader', 'Top rank in a batch!'),
    { id: 'growth-mindset', title: 'Growth Mindset', detail: 'Improved your score by 20%!', earned: improvedScoreBy20Percent },
    { id: 'gold-achiever', title: 'Gold Achiever', detail: 'Scored 95%+!', earned: hasScoreAtLeast(95) > 0 },
    { id: 'test-master', title: 'Test Master', detail: 'Completed 15+ tests!', earned: results.length >= 15 },
    { id: 'knowledge-seeker', title: 'Knowledge Seeker', detail: 'Attempted 20+ tests!', earned: results.length >= 20 },
    { id: 'quick-learner', title: 'Quick Learner', detail: 'Solved questions faster!', earned: learnedToSolveFaster },
    { id: 'diamond-learner', title: 'Diamond Learner', detail: 'Scored 90%+ in 3 tests!', earned: hasScoreAtLeast(90) >= 3 },
    { id: 'exam-warrior', title: 'Exam Warrior', detail: 'Completed 25 tests!', earned: results.length >= 25 },
    rankedBadges('ultimate-performer', 'Ultimate Performer', 'Top 1% in CETNova!'),
    { id: '100-club', title: '100 Club', detail: 'Attempted 100 questions!', earned: results.reduce((sum, result) => sum + getQuestionCount(result), 0) >= 100 },
    rankedBadges('progress-pro', 'Progress Pro', 'Improved rank in multiple batches!'),
    rankedBadges('cetnova-all-rounder', 'CETNova All-Rounder', 'Top 3 in most batches!'),
    { id: 'final-boss', title: 'Final Boss', detail: 'Completed all 25 batches!', earned: false, pendingReason: 'batch-history' },
    { id: 'legend', title: 'Legend', detail: 'Earn all badges!', earned: false, pendingReason: 'other-badges' },
  ]

  const legend = badges.find(badge => badge.id === 'legend')
  if (legend) {
    legend.earned = badges.filter(badge => badge.id !== 'legend').every(badge => badge.earned)
    if (legend.earned) delete legend.pendingReason
  }

  return badges
}
