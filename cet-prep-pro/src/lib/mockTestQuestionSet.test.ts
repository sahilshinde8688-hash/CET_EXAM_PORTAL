import { describe, expect, it } from 'vitest'
import { selectConfiguredQuestions } from './mockTestQuestionSet'

describe('selectConfiguredQuestions', () => {
  const questions = [{ _id: 'question-1' }, { _id: 'question-2' }]

  it('returns the exact configured questions in test order', () => {
    expect(selectConfiguredQuestions(['question-2', 'question-1'], questions))
      .toEqual([questions[1], questions[0]])
  })

  it('does not silently substitute questions when a configured question is missing', () => {
    expect(() => selectConfiguredQuestions(['question-1', 'missing-question'], questions))
      .toThrow('One or more questions for this mock test are unavailable.')
  })

  it('rejects mock tests without configured questions', () => {
    expect(() => selectConfiguredQuestions([], questions))
      .toThrow('This mock test has no questions configured.')
  })
})
