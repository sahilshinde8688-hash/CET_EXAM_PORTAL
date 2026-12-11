import type { Question } from './api'

export type SolutionFilter = 'all' | 'incorrect' | 'unattempted' | 'correct'

export interface ReviewedQuestion {
  q: Question
  originalIndex: number
  userAns: number | null
  isCorrect: boolean
  isIncorrect: boolean
  isUnanswered: boolean
}

export function paginateReviewedQuestions(
  questions: ReviewedQuestion[],
  page: number,
  pageSize: number,
): ReviewedQuestion[] {
  const safePageSize = Math.max(1, Math.floor(pageSize))
  const safePage = Math.max(0, Math.floor(page))
  return questions.slice(safePage * safePageSize, (safePage + 1) * safePageSize)
}

export function getQuestionReviewData(
  questions: Question[],
  answers: Record<string, number | string>,
  filter: SolutionFilter,
) {
  const reviewedQuestions = questions.map((q, originalIndex) => {
    const answer = answers[q._id]
    const userAns = answer === undefined ? null : Number(answer)
    const isUnanswered = userAns === null
    const isCorrect = !isUnanswered && userAns === Number(q.correctIndex ?? 0)
    return {
      q,
      originalIndex,
      userAns,
      isCorrect,
      isIncorrect: !isUnanswered && !isCorrect,
      isUnanswered,
    }
  })

  const counts = reviewedQuestions.reduce((result, question) => {
    if (question.isCorrect) result.correct += 1
    else if (question.isIncorrect) result.incorrect += 1
    else result.unattempted += 1
    return result
  }, { correct: 0, incorrect: 0, unattempted: 0 })

  const filteredQuestions = filter === 'all'
    ? reviewedQuestions
    : reviewedQuestions.filter(question => {
      if (filter === 'correct') return question.isCorrect
      if (filter === 'incorrect') return question.isIncorrect
      return question.isUnanswered
    })

  return { counts, filteredQuestions }
}
