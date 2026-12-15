import { describe, expect, it } from 'vitest'
import { addQuestionIdsWithinLimit, MAX_TEST_QUESTIONS } from './mockTestQuestionLimit'

describe('mock test question limit', () => {
  it('allows exactly 200 unique questions', () => {
    const ids = Array.from({ length: MAX_TEST_QUESTIONS }, (_, index) => `q${index}`)

    expect(addQuestionIdsWithinLimit([], ids)).toHaveLength(MAX_TEST_QUESTIONS)
  })

  it('ignores duplicate IDs and does not add questions beyond 200', () => {
    const selected = Array.from({ length: MAX_TEST_QUESTIONS - 1 }, (_, index) => `q${index}`)

    expect(addQuestionIdsWithinLimit(selected, ['q0', 'last', 'overflow']))
      .toHaveLength(MAX_TEST_QUESTIONS)
    expect(addQuestionIdsWithinLimit(selected, ['q0', 'last', 'overflow']).at(-1)).toBe('last')
  })
})
