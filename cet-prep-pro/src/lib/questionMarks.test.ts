import { describe, expect, it } from 'vitest'
import { getFixedMarksForSubject, getQuestionMarks } from './questionMarks'

describe('subject question marks', () => {
  it.each(['Physics', 'CHEMISTRY', 'Biology'])('sets %s questions to one mark', subject => {
    expect(getQuestionMarks(subject, 4)).toBe(1)
  })

  it.each(['Mathematics', 'Math', 'Maths'])('sets %s questions to two marks', subject => {
    expect(getQuestionMarks(subject, 1)).toBe(2)
  })

  it('keeps the existing mark value for other subjects', () => {
    expect(getFixedMarksForSubject('General')).toBeUndefined()
    expect(getQuestionMarks('General', 3)).toBe(3)
  })
})
