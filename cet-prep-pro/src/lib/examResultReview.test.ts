import { describe, expect, it } from 'vitest'
import { getQuestionReviewData, paginateReviewedQuestions } from './examResultReview'
import type { Question } from './api'

const createQuestion = (id: string, correctIndex: number): Question => ({
  _id: id,
  subject: 'Mathematics',
  topic: 'Algebra',
  text: `Question ${id}`,
  options: ['A', 'B', 'C', 'D'],
  correctIndex,
  marks: 1,
  negativeMarks: 0,
  difficulty: 'Easy',
  isActive: true,
})

const questions = [
  createQuestion('correct', 1),
  createQuestion('incorrect', 2),
  createQuestion('unanswered', 0),
]

describe('getQuestionReviewData', () => {
  const answers = { correct: '1', incorrect: 0 }

  it('classifies correct, incorrect, and unanswered records and counts them', () => {
    const { counts, filteredQuestions } = getQuestionReviewData(questions, answers, 'all')

    expect(counts).toEqual({ correct: 1, incorrect: 1, unattempted: 1 })
    expect(filteredQuestions.map(question => question.q._id)).toEqual(['correct', 'incorrect', 'unanswered'])
    expect(filteredQuestions.map(question => question.originalIndex)).toEqual([0, 1, 2])
  })

  it.each([
    ['correct', ['correct']],
    ['incorrect', ['incorrect']],
    ['unattempted', ['unanswered']],
  ] as const)('filters to %s questions', (filter, expectedIds) => {
    const { filteredQuestions } = getQuestionReviewData(questions, answers, filter)

    expect(filteredQuestions.map(question => question.q._id)).toEqual(expectedIds)
  })

  it('limits each rendered page and returns the final partial page', () => {
    const largeReview = Array.from({ length: 24 }, (_, index) =>
      createQuestion(`question-${index}`, 0),
    )
    const { filteredQuestions } = getQuestionReviewData(largeReview, {}, 'all')

    expect(paginateReviewedQuestions(filteredQuestions, 0, 10)).toHaveLength(10)
    expect(paginateReviewedQuestions(filteredQuestions, 1, 10).map(item => item.q._id))
      .toEqual(Array.from({ length: 10 }, (_, index) => `question-${index + 10}`))
    expect(paginateReviewedQuestions(filteredQuestions, 2, 10).map(item => item.q._id))
      .toEqual(['question-20', 'question-21', 'question-22', 'question-23'])
  })
})
